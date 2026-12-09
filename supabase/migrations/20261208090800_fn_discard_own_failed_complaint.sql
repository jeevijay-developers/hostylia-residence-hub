-- =============================================================================
-- B10 (Mobile v2 backend contract): fn_discard_own_failed_complaint + complaint-media creator policies.
--
-- Ports web discardFailedComplaint (src/lib/student.functions.ts), which uses the service role.
-- A student (or, for B14, a parent) submits a complaint, then uploads photo 1. If that photo step
-- fails, the client rolls the submission back so a retry does not leave a photo-less duplicate:
--   1. it removes the object it uploaded (storage policy below; web used the service role);
--   2. it calls this RPC, which soft-deletes the complaint.
--
-- Guard rails (web parity): only the creator, only within 10 minutes of creation, and only while
-- nothing is attached (a live documents row) and nobody has commented. A missing / already
-- discarded complaint returns {discarded:false, reason:'not_found'} (idempotent retry).
--
-- fn_complaints_guard_self_update blocks deleted_at changes for students and parents even inside a
-- SECURITY DEFINER function (it reads auth.uid()). It is amended to let exactly this discard through:
-- the transaction-local setting hostylia.discard_complaint_id must name the row, the row must be the
-- caller's own complaint created in the last 10 minutes, and only deleted_at / deleted_by change.
-- Every other staff-controlled column stays locked.
--
-- Storage (bucket complaint-media, path {tenant_id}/{property_id}/{complaint_id}/{file}):
--   * "complaint-media creator delete recent" (DELETE): the creator of a complaint created in the last
--     10 minutes may delete objects in its folder that no live documents row references;
--   * "complaint-media creator read recent" (SELECT): the same objects are readable by their creator.
--     The storage API deletes with RETURNING, which also needs a SELECT policy; the existing student
--     read policy stops matching once the complaint is soft-deleted, and parents have none before B14.
--   Both call can_delete_own_recent_complaint_media(), which the RLS tests call directly as well.
--
-- The RPC returns the object names still in the complaint folder (storage_paths), so the client can
-- remove any leftovers under the same policy. SQL cannot remove storage objects safely (the storage
-- API owns the files), so nothing is deleted from storage here.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Storage helper + policies
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_delete_own_recent_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.complaints c
        WHERE c.id::text = (storage.foldername(_object_name))[3]
          AND c.tenant_id::text = (storage.foldername(_object_name))[1]
          AND c.property_id::text = (storage.foldername(_object_name))[2]
          AND c.created_by = _user_id
          AND c.created_at > now() - interval '10 minutes'
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.documents d
        WHERE d.storage_bucket = 'complaint-media'
          AND d.storage_path = _object_name
          AND d.deleted_at IS NULL
     );
$$;

REVOKE ALL ON FUNCTION public.can_delete_own_recent_complaint_media(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_delete_own_recent_complaint_media(uuid, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "complaint-media creator delete recent" ON storage.objects;
CREATE POLICY "complaint-media creator delete recent"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'complaint-media'
    AND public.can_delete_own_recent_complaint_media((SELECT auth.uid()), name)
  );

DROP POLICY IF EXISTS "complaint-media creator read recent" ON storage.objects;
CREATE POLICY "complaint-media creator read recent"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'complaint-media'
    AND public.can_delete_own_recent_complaint_media((SELECT auth.uid()), name)
  );

-- ---------------------------------------------------------------------------
-- 2. Guard amendment (body otherwise identical to 20260807075627 / live definition)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_complaints_guard_self_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_valid_reopen boolean;
  v_is_discard boolean;
BEGIN
  IF public.fn_is_acting_as_student_only(NEW.tenant_id) THEN
    v_is_valid_reopen :=
      OLD.status IN ('RESOLVED', 'CLOSED')
      AND NEW.status = 'REOPENED'
      AND OLD.reopen_until IS NOT NULL
      AND now() <= OLD.reopen_until;

    -- fn_discard_own_failed_complaint: the creator soft-deletes their own brand-new complaint.
    v_is_discard :=
      coalesce(current_setting('hostylia.discard_complaint_id', true), '') = NEW.id::text
      AND OLD.deleted_at IS NULL
      AND NEW.deleted_at IS NOT NULL
      AND OLD.created_by IS NOT NULL
      AND OLD.created_by = auth.uid()
      AND OLD.created_at > now() - interval '10 minutes';

    -- Students may only edit description, title, priority (downgrade), attachments;
    -- or reopen their own RESOLVED/CLOSED complaint within the 48h reopen window.
    IF NEW.tenant_id            IS DISTINCT FROM OLD.tenant_id
    OR NEW.property_id          IS DISTINCT FROM OLD.property_id
    OR NEW.block_id             IS DISTINCT FROM OLD.block_id
    OR NEW.student_id           IS DISTINCT FROM OLD.student_id
    OR NEW.complaint_number     IS DISTINCT FROM OLD.complaint_number
    OR NEW.category_id          IS DISTINCT FROM OLD.category_id
    OR (NEW.status IS DISTINCT FROM OLD.status AND NOT v_is_valid_reopen)
    OR NEW.assigned_to          IS DISTINCT FROM OLD.assigned_to
    OR NEW.assigned_at          IS DISTINCT FROM OLD.assigned_at
    OR NEW.resolved_at          IS DISTINCT FROM OLD.resolved_at
    OR NEW.resolution_summary   IS DISTINCT FROM OLD.resolution_summary
    OR NEW.closed_at            IS DISTINCT FROM OLD.closed_at
    OR NEW.sla_due_at           IS DISTINCT FROM OLD.sla_due_at
    OR NEW.sla_breached_at      IS DISTINCT FROM OLD.sla_breached_at
    OR NEW.reopen_until         IS DISTINCT FROM OLD.reopen_until
    OR (NEW.deleted_at          IS DISTINCT FROM OLD.deleted_at AND NOT v_is_discard)
    OR (NEW.deleted_by          IS DISTINCT FROM OLD.deleted_by AND NOT v_is_discard)
    THEN
      RAISE EXCEPTION 'Students may not modify staff-controlled complaint columns';
    END IF;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_complaints_guard_self_update() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. The RPC
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_discard_own_failed_complaint(p_complaint_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_c public.complaints%ROWTYPE;
  v_prefix text;
  v_paths jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  SELECT * INTO v_c FROM public.complaints
   WHERE id = p_complaint_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('discarded', false, 'reason', 'not_found', 'storage_paths', '[]'::jsonb);
  END IF;

  IF v_c.created_by IS DISTINCT FROM v_uid
     OR NOT (public.is_owning_student(v_uid, v_c.student_id)
             OR public.is_guardian_of_student(v_uid, v_c.student_id)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'COMPLAINT_FORBIDDEN';
  END IF;

  IF v_c.created_at <= now() - interval '10 minutes' THEN
    RAISE EXCEPTION 'Complaint is too old to discard' USING ERRCODE = '23514', HINT = 'COMPLAINT_TOO_OLD';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.documents d
     WHERE d.owner_type = 'COMPLAINT' AND d.owner_id = v_c.id AND d.deleted_at IS NULL
  ) THEN
    RETURN jsonb_build_object('discarded', false, 'reason', 'has_attachments', 'storage_paths', '[]'::jsonb);
  END IF;

  IF EXISTS (SELECT 1 FROM public.complaint_comments cc WHERE cc.complaint_id = v_c.id) THEN
    RETURN jsonb_build_object('discarded', false, 'reason', 'has_comments', 'storage_paths', '[]'::jsonb);
  END IF;

  PERFORM set_config('hostylia.discard_complaint_id', v_c.id::text, true);
  UPDATE public.complaints
     SET deleted_at = now(), deleted_by = v_uid
   WHERE id = v_c.id;
  PERFORM set_config('hostylia.discard_complaint_id', '', true);

  -- Leftover uploads in the complaint folder; the client removes them via the storage API
  -- ("complaint-media creator delete recent").
  v_prefix := v_c.tenant_id::text || '/' || v_c.property_id::text || '/' || v_c.id::text || '/';
  SELECT coalesce(jsonb_agg(o.name ORDER BY o.name), '[]'::jsonb)
    INTO v_paths
    FROM storage.objects o
   WHERE o.bucket_id = 'complaint-media'
     AND left(o.name, char_length(v_prefix)) = v_prefix;

  RETURN jsonb_build_object('discarded', true, 'storage_paths', v_paths);
END $$;

REVOKE ALL ON FUNCTION public.fn_discard_own_failed_complaint(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_discard_own_failed_complaint(uuid) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B10') ON CONFLICT DO NOTHING;
