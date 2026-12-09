-- B13 / S2: audience-aware notice reads.
--
-- Problem: policy "notices read published in tenant" let ANY tenant member (anyone with a
-- tenant_memberships row who passes can_student_view_notices) read EVERY published notice in the
-- tenant, whatever its audience_type or property. Students therefore saw PARENTS / WARDENS /
-- ACCOUNTANTS / CUSTOM notices and other properties' notices; parents saw STUDENTS notices.
--
-- Live policy set on public.notices before this migration (pg_policies, 2026-12-07):
--   SELECT "notices author or admin manage"   created_by = auth.uid() OR can_manage_notices(...)      (unchanged)
--   SELECT "notices read by linked parent"     PUBLISHED, ALL/PARENTS, is_guardian_of_property,
--                                              can_guardian_view_notices                              (unchanged)
--   SELECT "notices read published in tenant"  PUBLISHED, tenant_memberships row,
--                                              can_student_view_notices(auth.uid())                   (DROPPED)
--   INSERT "notices insert by warden or admin"                                                        (unchanged)
--   UPDATE "notices update by author or admin"                                                        (unchanged)
-- audience_type CHECK: ALL, STUDENTS, PARENTS, WARDENS, ACCOUNTANTS, CUSTOM. notices has no block
-- column and no block-scoped audience, so there is nothing block-level to preserve.
--
-- Replacement reads:
--   * "notices read published staff": any active, unrevoked HOSTEL_ADMIN / WARDEN / ACCOUNTANT role
--     assignment in the notice's tenant -> every published notice in the tenant, as today (D9: this
--     includes a Warden with an empty permission bag, who fails can_manage_notices).
--   * "notices read published student": the caller has a live students row in the notice's tenant AND
--     property, passes can_student_view_notices (permission flag + KYC gate, as today), and the
--     audience is ALL / STUDENTS, or CUSTOM with a notice_recipients row for that student.
--   * Parents keep only "notices read by linked parent" (ALL / PARENTS, linked child's property,
--     portal access + can_view_notices).
-- Both helpers are SECURITY DEFINER because notice_recipients / role_assignments RLS would hide the
-- rows a student needs to be matched against. They read auth.uid() themselves and take no user id
-- (QA BWR-4): a SECURITY DEFINER helper granted to `authenticated` that accepted an arbitrary user id
-- would let any signed-in caller ask "is user X staff in tenant Y" / "can student X read notice Z"
-- about someone else (a role / enrolment oracle). Only the caller's own answer is ever computed.
--
-- Web impact (every from("notices") read in src/): admin/warden/accountant screens
-- (property-notices.ts, admin-activity.ts, notice.functions.ts loadNotice) are covered by the staff
-- policy or "notices author or admin manage"; the student/parent feed (notifications.ts useNotices)
-- simply receives fewer rows. No web edits needed.

-- Re-runnable: drop the first-draft (_user_id, ...) signatures if a draft of this file was applied
-- (their policies first, which depend on them; both are recreated below).
DROP POLICY IF EXISTS "notices read published staff" ON public.notices;
DROP POLICY IF EXISTS "notices read published student" ON public.notices;
DROP FUNCTION IF EXISTS public.fn_is_tenant_staff(uuid, uuid);
DROP FUNCTION IF EXISTS public.fn_student_can_read_notice(uuid, uuid, uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.fn_is_tenant_staff(_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = auth.uid()
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND ra.role IN ('HOSTEL_ADMIN'::public.app_role, 'WARDEN'::public.app_role, 'ACCOUNTANT'::public.app_role)
  );
$$;

REVOKE ALL ON FUNCTION public.fn_is_tenant_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_tenant_staff(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_student_can_read_notice(
  _notice_id uuid,
  _tenant_id uuid,
  _property_id uuid,
  _audience_type text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _audience_type IN ('ALL', 'STUDENTS', 'CUSTOM')
     AND public.can_student_view_notices(auth.uid())
     AND EXISTS (
       SELECT 1
         FROM public.students s
        WHERE s.profile_id = auth.uid()
          AND s.deleted_at IS NULL
          AND s.tenant_id = _tenant_id
          AND s.property_id = _property_id
          AND (
            _audience_type IN ('ALL', 'STUDENTS')
            OR (
              _audience_type = 'CUSTOM'
              AND EXISTS (
                SELECT 1
                  FROM public.notice_recipients nr
                 WHERE nr.notice_id = _notice_id
                   AND nr.student_id = s.id
              )
            )
          )
     );
$$;

REVOKE ALL ON FUNCTION public.fn_student_can_read_notice(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_student_can_read_notice(uuid, uuid, uuid, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "notices read published in tenant" ON public.notices;

DROP POLICY IF EXISTS "notices read published staff" ON public.notices;
CREATE POLICY "notices read published staff"
  ON public.notices
  FOR SELECT
  TO authenticated
  USING (
    status = 'PUBLISHED'
    AND deleted_at IS NULL
    AND public.fn_is_tenant_staff(tenant_id)
  );

DROP POLICY IF EXISTS "notices read published student" ON public.notices;
CREATE POLICY "notices read published student"
  ON public.notices
  FOR SELECT
  TO authenticated
  USING (
    status = 'PUBLISHED'
    AND deleted_at IS NULL
    AND public.fn_student_can_read_notice(id, tenant_id, property_id, audience_type)
  );

INSERT INTO public.backend_capabilities (key) VALUES ('B13') ON CONFLICT DO NOTHING;
