-- =============================================================================
-- B9 (Mobile v2 backend contract): fn_register_kyc_document.
--
-- Ports the KYC branch of web registerDocument (src/lib/student.functions.ts) into one transaction:
--   1. the student uploads the file to the kyc-documents bucket first (storage policy
--      "kyc student self write": segment 3 = 'students', segment 4 = own student);
--   2. this RPC inserts the documents row for that already-uploaded object;
--   3. it soft-deletes the owner's live REJECTED documents of the SAME type, so a re-upload supersedes
--      the rejected one and the KYC gate (is_student_kyc_verified / hasRejected) can clear.
--
-- Why an RPC: there is no student UPDATE policy on documents, so web supersedes with the service role.
-- A direct insert from mobile could not supersede, which would keep the KYC gate closed.
--
-- Differences from web registerDocument (intentional, per contract):
--   * superseding is limited to the same document_type (web supersedes every REJECTED doc of the owner);
--   * the object must exist in storage.objects and sit under the student's own folder;
--   * a live PENDING/VERIFIED document of a single-slot type (AADHAAR, COLLEGE_ID, PHOTO) blocks a
--     second upload; OTHER allows at most 5 live, non-rejected documents.
--
-- Format and size rules stay in trg_validate_kyc_document (fn_validate_kyc_document). Its
-- check_violation (23514) messages pass through unchanged; mobile shows them as-is.
--
-- Idempotency: uniq_documents_bucket_path makes a retry with the same path fail with a hint-less 23505
-- (mobile treats that as "already registered" and refetches).
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_register_kyc_document(
  p_student_id uuid,
  p_document_type text,
  p_storage_path text,
  p_original_filename text,
  p_mime_type text,
  p_size_bytes bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_student public.students%ROWTYPE;
  v_type text := upper(btrim(coalesce(p_document_type, '')));
  v_path text := btrim(coalesce(p_storage_path, ''));
  v_filename text := btrim(coalesce(p_original_filename, ''));
  v_mime text := lower(btrim(coalesce(p_mime_type, '')));
  v_prefix text;
  v_doc_id uuid;
  v_superseded integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  SELECT * INTO v_student FROM public.students
   WHERE id = p_student_id AND deleted_at IS NULL;
  -- A missing student and someone else's student look the same to the caller.
  IF NOT FOUND OR NOT public.can_student_edit_profile(v_uid, p_student_id) THEN
    RAISE EXCEPTION 'You can only upload documents for your own profile'
      USING ERRCODE = '42501', HINT = 'KYC_FORBIDDEN';
  END IF;

  IF v_type NOT IN ('AADHAAR', 'COLLEGE_ID', 'PHOTO', 'OTHER') THEN
    RAISE EXCEPTION 'Invalid document type. Choose one of: AADHAAR, COLLEGE_ID, PHOTO, OTHER.'
      USING ERRCODE = '22023', HINT = 'KYC_TYPE_INVALID';
  END IF;

  IF v_filename = '' OR char_length(v_filename) > 200 OR v_mime = '' OR char_length(v_mime) > 120 THEN
    RAISE EXCEPTION 'The file name and type are required'
      USING ERRCODE = '22023', HINT = 'KYC_FILE_INVALID';
  END IF;

  -- {tenant_id}/{property_id}/students/{student_id}/... (the web path; matches "kyc student self write").
  v_prefix := v_student.tenant_id::text || '/' || v_student.property_id::text || '/students/'
              || v_student.id::text || '/';
  IF char_length(v_path) <= char_length(v_prefix)
     OR left(v_path, char_length(v_prefix)) <> v_prefix
     OR position('..' IN v_path) > 0 THEN
    RAISE EXCEPTION 'The file was uploaded to the wrong folder'
      USING ERRCODE = '22023', HINT = 'KYC_PATH_INVALID';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.objects o
     WHERE o.bucket_id = 'kyc-documents' AND o.name = v_path
  ) THEN
    RAISE EXCEPTION 'The file has not been uploaded yet'
      USING ERRCODE = '22023', HINT = 'KYC_FILE_NOT_UPLOADED';
  END IF;

  -- Serialize registrations of the same student + type, so two parallel uploads cannot both pass
  -- the slot checks below.
  PERFORM pg_advisory_xact_lock(hashtextextended('kyc-document:' || v_student.id::text || ':' || v_type, 0));

  -- A retry of a call that already registered this object: hint-less 23505 (contract: mobile treats
  -- it as "already registered" and refetches), checked before the slot rules so the retry is not
  -- reported as KYC_DOCUMENT_EXISTS. Same outcome as uniq_documents_bucket_path on the insert.
  IF EXISTS (
    SELECT 1 FROM public.documents d
     WHERE d.storage_bucket = 'kyc-documents' AND d.storage_path = v_path
  ) THEN
    RAISE EXCEPTION 'This file is already registered' USING ERRCODE = '23505';
  END IF;

  IF v_type IN ('AADHAAR', 'COLLEGE_ID', 'PHOTO') THEN
    IF EXISTS (
      SELECT 1 FROM public.documents d
       WHERE d.owner_type = 'STUDENT' AND d.owner_id = v_student.id
         AND d.document_type = v_type AND d.deleted_at IS NULL
         AND d.verification_status IN ('PENDING', 'VERIFIED')
    ) THEN
      RAISE EXCEPTION 'This document has already been submitted'
        USING ERRCODE = '23505', HINT = 'KYC_DOCUMENT_EXISTS';
    END IF;
  ELSE
    IF (
      SELECT count(*) FROM public.documents d
       WHERE d.owner_type = 'STUDENT' AND d.owner_id = v_student.id
         AND d.document_type = 'OTHER' AND d.deleted_at IS NULL
         AND d.verification_status <> 'REJECTED'
    ) >= 5 THEN
      RAISE EXCEPTION 'You can upload at most 5 other documents'
        USING ERRCODE = '23505', HINT = 'KYC_DOCUMENT_LIMIT';
    END IF;
  END IF;

  -- trg_validate_kyc_document enforces format / size (declared and stored) on this insert.
  INSERT INTO public.documents (
    tenant_id, property_id, owner_type, owner_id, document_type,
    storage_bucket, storage_path, original_filename, mime_type, size_bytes,
    status, verification_status, created_by
  ) VALUES (
    v_student.tenant_id, v_student.property_id, 'STUDENT', v_student.id, v_type,
    'kyc-documents', v_path, v_filename, v_mime, p_size_bytes,
    'AVAILABLE', 'PENDING', v_uid
  )
  RETURNING id INTO v_doc_id;

  -- Supersede only after the insert succeeded, so a failed insert never leaves zero live documents.
  UPDATE public.documents d
     SET deleted_at = now(), deleted_by = v_uid
   WHERE d.tenant_id = v_student.tenant_id
     AND d.owner_type = 'STUDENT' AND d.owner_id = v_student.id
     AND d.document_type = v_type
     AND d.verification_status = 'REJECTED'
     AND d.deleted_at IS NULL
     AND d.id <> v_doc_id;
  GET DIAGNOSTICS v_superseded = ROW_COUNT;

  RETURN jsonb_build_object('document_id', v_doc_id, 'superseded', v_superseded);
END $$;

REVOKE ALL ON FUNCTION public.fn_register_kyc_document(uuid, text, text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_kyc_document(uuid, text, text, text, text, bigint) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B9') ON CONFLICT DO NOTHING;
