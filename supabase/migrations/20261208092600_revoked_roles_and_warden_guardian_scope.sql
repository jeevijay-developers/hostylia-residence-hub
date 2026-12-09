-- =============================================================================
-- Phase 7 QA follow-ups BWR-1 and BWR-5 (2026-12-08). Deploy after 20261208092500.
--
-- BWR-1: a revoked role assignment must grant nothing, whichever helper reads it.
--   Staff revocation (revokeStaff) writes is_active = false AND revoked_at together, but ~90 legacy
--   SECURITY DEFINER helpers (has_tenant_role, has_operational_permission_property, can_view_students,
--   warden_can_read_property, ...) test only is_active. A row with revoked_at set and is_active still
--   true (a hand edit, an older script, a future code path) would therefore keep its access through
--   every one of them. Rather than re-auditing each helper, the table now cannot hold that state:
--   a BEFORE INSERT / UPDATE trigger forces is_active = false whenever revoked_at is set. Reinstating
--   someone means clearing revoked_at, which every existing reinstatement path already does
--   (fn_activate_my_invites only activates rows with revoked_at IS NULL). The backfill below is a
--   no-op on live data (0 such rows on 2026-12-08) and makes the invariant hold for existing rows.
--   Side effect by design: the guardians relink guard (20261208092300) and guardians_write_staff,
--   which use has_tenant_role, become revoked-aware with no further change.
--
-- BWR-5: wardens read guardians / guardian links only for students they can see.
--   Before: guardians_select_scoped and student_guardians_select_scoped let ANY active WARDEN of the
--   tenant read every family's guardian name, phone, email and address, at every property. A warden's
--   students access is property-scoped (students warden read = can_view_students, i.e. an active
--   WARDEN assignment for that property or tenant-wide, students_view not switched off), so the
--   guardian rows behind those students now follow the same rule:
--     * student_guardians: a warden reads a link when they can view that student (students_view) and
--       writes it when they can edit that student (students_edit), on their own properties only.
--     * guardians: a warden reads (and updates / deletes) a guardian who has a link to a student they
--       can view (edit), plus guardians with no link at all yet (a guardian is created a moment before
--       it is linked; INSERT ... RETURNING must still see it).
--   Blocks: students RLS is property-level (no block filter), so a block-scoped warden sees the same
--   students, and therefore the same guardians, as a property-wide warden of that property. Guardian
--   access is never wider than student access and never narrower; block-level visibility would need
--   a students policy change first and is not introduced here.
--   Hostel Admins stay tenant-wide; accountants keep the B25 rules (fn_accountant_reads_*); parents
--   and students keep their own rows; Super Admins everything.
--
--   Phone de-duplication: staff screens re-use the tenant's existing guardian with the same phone
--   (as fn_register_student does) instead of creating a second row. With property-scoped reads a
--   warden can no longer SEE a sibling's guardian at another property, so that lookup moves into
--   fn_staff_upsert_guardian (SECURITY DEFINER): it finds or creates the guardian for a student the
--   caller can edit and returns only the id. Web callers: updateStudentDetails / savePrimaryGuardian
--   (student-admin.functions.ts) and confirmStudentAdmission (student.functions.ts).
--
-- Every new helper reads auth.uid() itself and takes no user id (no role oracle, see BWR-4).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. BWR-1: revoked => inactive
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_role_assignments_revoked_inactive()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL THEN
    NEW.is_active := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_role_assignments_revoked_inactive() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_role_assignments_revoked_inactive ON public.role_assignments;
CREATE TRIGGER trg_role_assignments_revoked_inactive
  BEFORE INSERT OR UPDATE ON public.role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.fn_role_assignments_revoked_inactive();

UPDATE public.role_assignments
   SET is_active = false
 WHERE revoked_at IS NOT NULL AND is_active;

-- -----------------------------------------------------------------------------
-- 2. BWR-5 helpers (caller-only, SECURITY DEFINER so the guardian / link / role rows they match on
--    are not themselves hidden by RLS)
-- -----------------------------------------------------------------------------

-- The caller holds an active, unrevoked WARDEN assignment covering this student's property (or the
-- whole tenant) and _permission is not switched off on it. Same rule as has_operational_permission_property
-- for a warden, restricted to the WARDEN role and to keys a warden holds by default.
CREATE OR REPLACE FUNCTION public.fn_warden_student_access(_student_id uuid, _permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _permission IN ('students_view', 'students_edit')
     AND EXISTS (
       SELECT 1
         FROM public.students s
         JOIN public.role_assignments ra
           ON ra.tenant_id = s.tenant_id
          AND ra.user_id = auth.uid()
          AND ra.role = 'WARDEN'::public.app_role
          AND ra.is_active = true
          AND ra.revoked_at IS NULL
          AND (ra.property_id IS NULL OR ra.property_id = s.property_id)
          AND (ra.permissions ->> _permission) IS DISTINCT FROM 'false'
        WHERE s.id = _student_id
     );
$$;

REVOKE ALL ON FUNCTION public.fn_warden_student_access(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_warden_student_access(uuid, text) TO authenticated, service_role;

-- A warden reaches a guardian through any link (current or past) to a student they can view / edit.
-- A guardian with no link row at all is visible to every warden of its tenant: it has just been
-- created (and is about to be linked) or is an orphan with no family attached.
CREATE OR REPLACE FUNCTION public.fn_warden_guardian_access(_guardian_id uuid, _permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
           SELECT 1
             FROM public.student_guardians sg
            WHERE sg.guardian_id = _guardian_id
              AND public.fn_warden_student_access(sg.student_id, _permission)
         )
      OR (
           _permission IN ('students_view', 'students_edit')
           AND NOT EXISTS (SELECT 1 FROM public.student_guardians sg WHERE sg.guardian_id = _guardian_id)
           AND EXISTS (
             SELECT 1
               FROM public.guardians g
               JOIN public.role_assignments ra
                 ON ra.tenant_id = g.tenant_id
                AND ra.user_id = auth.uid()
                AND ra.role = 'WARDEN'::public.app_role
                AND ra.is_active = true
                AND ra.revoked_at IS NULL
              WHERE g.id = _guardian_id
           )
         );
$$;

REVOKE ALL ON FUNCTION public.fn_warden_guardian_access(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_warden_guardian_access(uuid, text) TO authenticated, service_role;

-- Guardian lookups by guardian_id (the policies above, the own-guardian branch of
-- student_guardians_select_scoped) had no index with guardian_id first.
CREATE INDEX IF NOT EXISTS idx_student_guardians_guardian ON public.student_guardians (guardian_id);

-- -----------------------------------------------------------------------------
-- 3. BWR-5 policies
-- -----------------------------------------------------------------------------

-- guardians: read
DROP POLICY IF EXISTS guardians_select_scoped ON public.guardians;
CREATE POLICY guardians_select_scoped ON public.guardians
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR profile_id = (SELECT auth.uid())
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
    OR public.fn_warden_guardian_access(id, 'students_view')
    OR public.fn_accountant_reads_guardian(id)
  );

-- guardians: write. Was one ALL policy for Super Admin / Hostel Admin / any tenant Warden.
DROP POLICY IF EXISTS guardians_write_staff ON public.guardians;
DROP POLICY IF EXISTS guardians_write_admin ON public.guardians;
CREATE POLICY guardians_write_admin ON public.guardians
  FOR ALL TO authenticated
  USING (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
  )
  WITH CHECK (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
  );

-- A new guardian has no link yet: any active warden of the tenant may create one (it is then linked
-- through student_guardians, which is property-scoped).
DROP POLICY IF EXISTS guardians_insert_warden ON public.guardians;
CREATE POLICY guardians_insert_warden ON public.guardians
  FOR INSERT TO authenticated
  WITH CHECK (public.has_tenant_role((SELECT auth.uid()), tenant_id, 'WARDEN'::public.app_role));

DROP POLICY IF EXISTS guardians_update_warden ON public.guardians;
CREATE POLICY guardians_update_warden ON public.guardians
  FOR UPDATE TO authenticated
  USING (public.fn_warden_guardian_access(id, 'students_edit'))
  WITH CHECK (public.has_tenant_role((SELECT auth.uid()), tenant_id, 'WARDEN'::public.app_role));

DROP POLICY IF EXISTS guardians_delete_warden ON public.guardians;
CREATE POLICY guardians_delete_warden ON public.guardians
  FOR DELETE TO authenticated
  USING (public.fn_warden_guardian_access(id, 'students_edit'));

-- student_guardians: read (every non-warden branch kept from 20261208092200)
DROP POLICY IF EXISTS student_guardians_select_scoped ON public.student_guardians;
CREATE POLICY student_guardians_select_scoped ON public.student_guardians
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
    OR public.fn_warden_student_access(student_id, 'students_view')
    OR public.fn_accountant_reads_student_link(student_id)
    OR public.is_own_student((SELECT auth.uid()), student_id)
    OR EXISTS (SELECT 1 FROM public.guardians g
                WHERE g.id = student_guardians.guardian_id AND g.profile_id = (SELECT auth.uid()))
  );

-- student_guardians: write. Was one ALL policy for Super Admin / Hostel Admin / any tenant Warden.
DROP POLICY IF EXISTS student_guardians_write_staff ON public.student_guardians;
DROP POLICY IF EXISTS student_guardians_write_admin ON public.student_guardians;
CREATE POLICY student_guardians_write_admin ON public.student_guardians
  FOR ALL TO authenticated
  USING (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
  )
  WITH CHECK (
    (SELECT public.is_super_admin((SELECT auth.uid())))
    OR public.has_tenant_role((SELECT auth.uid()), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
  );

DROP POLICY IF EXISTS student_guardians_write_warden ON public.student_guardians;
CREATE POLICY student_guardians_write_warden ON public.student_guardians
  FOR ALL TO authenticated
  USING (public.fn_warden_student_access(student_id, 'students_edit'))
  WITH CHECK (
    public.fn_warden_student_access(student_id, 'students_edit')
    AND public.has_tenant_role((SELECT auth.uid()), tenant_id, 'WARDEN'::public.app_role)
  );

-- -----------------------------------------------------------------------------
-- 4. fn_staff_upsert_guardian: tenant-wide phone de-duplication without tenant-wide reads
-- -----------------------------------------------------------------------------
-- For a student the caller may edit (Super Admin, Hostel Admin of the tenant, or a warden with
-- students_edit on the student's property): returns the id of the tenant's oldest live guardian with
-- this exact (already normalised) phone, filling in its email only when it has none, or creates the
-- guardian. A shared guardian's name / phone are never overwritten here. Returns the id only: the
-- caller links it to the student next (student_guardians, property-scoped), after which the guardian
-- is readable through the normal policies.
CREATE OR REPLACE FUNCTION public.fn_staff_upsert_guardian(
  _student_id uuid,
  _full_name text,
  _phone text,
  _email text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_name text := nullif(btrim(coalesce(_full_name, '')), '');
  v_phone text := nullif(btrim(coalesce(_phone, '')), '');
  v_email text := nullif(btrim(coalesce(_email, '')), '');
  v_id uuid;
  v_has_email boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF v_name IS NULL OR v_phone IS NULL THEN
    RAISE EXCEPTION 'Guardian name and phone are required' USING ERRCODE = '22023', HINT = 'GUARDIAN_INVALID';
  END IF;

  SELECT s.tenant_id INTO v_tenant
    FROM public.students s
   WHERE s.id = _student_id AND s.deleted_at IS NULL;

  -- An unknown student and one the caller may not edit get the same answer, so the error never
  -- tells whether another tenant's student id exists.
  IF v_tenant IS NULL OR NOT (
    public.is_super_admin(v_uid)
    OR public.has_tenant_role(v_uid, v_tenant, 'HOSTEL_ADMIN'::public.app_role)
    OR public.fn_warden_student_access(_student_id, 'students_edit')
  ) THEN
    RAISE EXCEPTION 'You don''t have permission to change this student''s guardian'
      USING ERRCODE = '42501', HINT = 'GUARDIAN_WRITE_DENIED';
  END IF;

  SELECT g.id, g.email IS NOT NULL
    INTO v_id, v_has_email
    FROM public.guardians g
   WHERE g.tenant_id = v_tenant AND g.phone = v_phone AND g.deleted_at IS NULL
   ORDER BY g.created_at ASC
   LIMIT 1;

  IF v_id IS NOT NULL THEN
    IF NOT v_has_email AND v_email IS NOT NULL THEN
      UPDATE public.guardians SET email = v_email WHERE id = v_id AND email IS NULL;
    END IF;
    RETURN v_id;
  END IF;

  INSERT INTO public.guardians (tenant_id, full_name, phone, email)
  VALUES (v_tenant, v_name, v_phone, v_email)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_staff_upsert_guardian(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_staff_upsert_guardian(uuid, text, text, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('BWR5') ON CONFLICT DO NOTHING;
