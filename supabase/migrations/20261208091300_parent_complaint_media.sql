-- =============================================================================
-- B14 (Mobile v2 backend contract): parent complaint photos.
--
-- Parents can already raise complaints for a linked child ("complaints parent insert":
-- created_by = auth.uid() + is_guardian_of_student + can_guardian_create_complaints) and read them
-- ("complaints parent read": link + both portal flags + can_view_complaints). They had no way to
-- attach photos, and no way to see the photos the student attached. This adds the parent half of the
-- complaint-media flow, mirroring 20261205100000_complaint_media_owner_scope.sql for students.
--
-- Storage layout (unchanged, same as the student flow):
--   bucket complaint-media, object name {tenant_id}/{property_id}/{complaint_id}/{epoch_ms}-{index}-{safe_name}
-- Folder 3 must be a complaint whose tenant / property match folders 1 / 2, so a parent can never
-- write into, or read from, a folder that belongs to a complaint they are not entitled to.
--
-- Upload (attach) rule: the parent CREATED the complaint (created_by = caller), it is not deleted, and
--   can_guardian_create_complaints(caller, student) still holds (linked, both portal flags, guardian
--   not deleted, sg.can_create_complaints). A parent cannot add photos to the student's own complaint.
--   The documents row must be an unverified complaint photo: document_type 'PHOTO', verification_status
--   NOT_REQUIRED / PENDING with no verifier fields, status UPLOADING / AVAILABLE, not deleted,
--   mime_type image/jpeg|png|webp and size_bytes <= 2 MB (the bucket's own limits).
-- Read rule: same as "complaints parent read" (linked, both portal flags, guardian not deleted,
--   sg.can_view_complaints), plus the complaint is not soft-deleted. Covers the student's photos too.
--
-- Staff access is unchanged ("complaint-media staff read", "documents admin all", "documents warden read").
-- Rollback of a failed first photo uses B10 (fn_discard_own_failed_complaint + "complaint-media creator
-- delete recent"), which already accepts parents.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Helpers (SECURITY DEFINER so the policies do not depend on the caller's
--    own read access to complaints / student_guardians / guardians).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_guardian_attach_complaint_document(
  _user_id uuid, _complaint_id uuid, _tenant_id uuid, _property_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
        WHERE c.id = _complaint_id
          AND c.tenant_id = _tenant_id
          AND c.property_id IS NOT DISTINCT FROM _property_id
          AND c.deleted_at IS NULL
          AND c.created_by = _user_id
          AND public.can_guardian_create_complaints(_user_id, c.student_id)
     );
$$;

REVOKE ALL ON FUNCTION public.can_guardian_attach_complaint_document(uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_guardian_attach_complaint_document(uuid, uuid, uuid, uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.can_guardian_attach_complaint_document(uuid, uuid, uuid, uuid) IS
  'B14: true when _user_id created this live complaint (tenant/property must match) for a child they may raise complaints for.';

CREATE OR REPLACE FUNCTION public.can_guardian_view_complaint_document(
  _user_id uuid, _complaint_id uuid, _tenant_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
         JOIN public.student_guardians sg ON sg.student_id = c.student_id
         JOIN public.guardians g ON g.id = sg.guardian_id
        WHERE c.id = _complaint_id
          AND c.tenant_id = _tenant_id
          AND c.deleted_at IS NULL
          AND sg.unlinked_at IS NULL
          AND sg.portal_access_enabled IS TRUE
          AND g.portal_access_enabled IS TRUE
          AND sg.can_view_complaints = true
          AND g.profile_id = _user_id
          AND g.deleted_at IS NULL
     );
$$;

REVOKE ALL ON FUNCTION public.can_guardian_view_complaint_document(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_guardian_view_complaint_document(uuid, uuid, uuid)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.can_guardian_view_complaint_document(uuid, uuid, uuid) IS
  'B14: true when _user_id is a linked, portal-enabled guardian with can_view_complaints for this live complaint''s student.';

-- ---------------------------------------------------------------------------
-- 2. documents policies (metadata rows for complaint photos)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "documents parent complaint insert" ON public.documents;
CREATE POLICY "documents parent complaint insert"
  ON public.documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_type = 'COMPLAINT'
    AND storage_bucket = 'complaint-media'
    AND created_by = (SELECT auth.uid())
    AND property_id IS NOT NULL
    AND storage_path LIKE (tenant_id::text || '/' || property_id::text || '/' || owner_id::text || '/%')
    -- Only an unverified complaint photo, matching the bucket rules (2 MB; JPG/PNG/WebP): a parent
    -- cannot mint a VERIFIED / REJECTED row, a misleading document type, or verifier fields.
    AND document_type = 'PHOTO'
    AND verification_status IN ('NOT_REQUIRED', 'PENDING')
    AND verified_by IS NULL
    AND verified_at IS NULL
    AND rejection_reason IS NULL
    AND status IN ('UPLOADING', 'AVAILABLE')
    AND deleted_at IS NULL
    AND mime_type IN ('image/jpeg', 'image/png', 'image/webp')
    AND (size_bytes IS NULL OR size_bytes <= 2097152)
    AND public.can_guardian_attach_complaint_document((SELECT auth.uid()), owner_id, tenant_id, property_id)
  );

DROP POLICY IF EXISTS "documents parent complaint read" ON public.documents;
CREATE POLICY "documents parent complaint read"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING (
    owner_type = 'COMPLAINT'
    AND public.can_guardian_view_complaint_document((SELECT auth.uid()), owner_id, tenant_id)
  );

-- ---------------------------------------------------------------------------
-- 3. storage.objects policies (bucket complaint-media, owner-scoped folders)
--
-- The complaint lookup lives in SECURITY DEFINER helpers that take the object name (same pattern as
-- B10's can_delete_own_recent_complaint_media). A plain EXISTS over public.complaints inside the policy
-- would run under the parent's own complaints RLS, which requires can_view_complaints: a parent allowed
-- to raise complaints but not to view them could then never upload. Folder ids are compared as text,
-- so a malformed object name is simply "no match", never a cast error.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_guardian_attach_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     -- Exactly {tenant}/{property}/{complaint}/{file}: no deeper folders for parent uploads.
     AND coalesce(array_length(storage.foldername(_object_name), 1), 0) = 3
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
        WHERE c.id::text = (storage.foldername(_object_name))[3]
          AND c.tenant_id::text = (storage.foldername(_object_name))[1]
          AND c.property_id::text = (storage.foldername(_object_name))[2]
          AND public.can_guardian_attach_complaint_document(_user_id, c.id, c.tenant_id, c.property_id)
     );
$$;

REVOKE ALL ON FUNCTION public.can_guardian_attach_complaint_media(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_guardian_attach_complaint_media(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_guardian_view_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
        WHERE c.id::text = (storage.foldername(_object_name))[3]
          AND c.tenant_id::text = (storage.foldername(_object_name))[1]
          AND c.property_id::text = (storage.foldername(_object_name))[2]
          AND public.can_guardian_view_complaint_document(_user_id, c.id, c.tenant_id)
     );
$$;

REVOKE ALL ON FUNCTION public.can_guardian_view_complaint_media(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_guardian_view_complaint_media(uuid, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "complaint-media parent insert own" ON storage.objects;
CREATE POLICY "complaint-media parent insert own"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'complaint-media'
    AND public.can_guardian_attach_complaint_media((SELECT auth.uid()), name)
  );

DROP POLICY IF EXISTS "complaint-media parent read" ON storage.objects;
CREATE POLICY "complaint-media parent read"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'complaint-media'
    AND public.can_guardian_view_complaint_media((SELECT auth.uid()), name)
  );

INSERT INTO public.backend_capabilities (key) VALUES ('B14') ON CONFLICT DO NOTHING;
