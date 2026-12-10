-- =============================================================================
-- B15 (Mobile v2 backend contract): parent reads — leave visibility + hostel contacts.
--
-- 1. "leave_requests_parent_read" (SELECT on leave_requests).
--    A linked guardian may read their child's leave requests (every status). Gate:
--      student_guardians.unlinked_at IS NULL, sg.portal_access_enabled, guardians.portal_access_enabled,
--      guardians.deleted_at IS NULL, guardians.profile_id = auth.uid(), sg.can_view_attendance = true.
--    Flag choice: student_guardians has no leave-specific flag. A leave is an attendance fact (the
--    attendance diff-save excludes leave rows, and staff read leave through can_view_attendance), so
--    can_view_attendance is the closest existing relationship flag. Parents get no write policy.
--
-- 2. fn_parent_hostel_contacts(p_student_id uuid) RETURNS jsonb.
--    Emergency contact for a child's current hostel: the property office (name, phone, email, address,
--    timezone) plus up to 5 "on duty" wardens. Caller: a linked, portal-enabled guardian of the student
--    (no extra flag: emergency contact is always allowed) or the student themself.
--
--    "On duty" (property_staff roster exists: shift_name / shift_start / shift_end + daily
--    property_staff_attendance, see 20261203090000_property_staff_roster.sql):
--      ROSTER — property_staff rows with deleted_at IS NULL, status 'ACTIVE', designation 'WARDEN', the
--        student's property, block_id NULL or the student's current allocation block, a shift covering
--        "now" in the property timezone (or no shift times at all; an overnight shift start > end covers
--        t >= start OR t < end; start = end is treated as a 24 h shift), and no ABSENT / ON_LEAVE
--        attendance row for today's property-local date. phone = property_staff.phone (a work contact
--        the hostel entered for the roster).
--      ROLE — only when ROSTER finds nobody: active WARDEN role_assignments for the property (block NULL
--        or the student's block) with names from profiles. phone is ALWAYS null for ROLE entries: login
--        phones are personal and are not exposed to parents; the app's Call button uses property.phone.
--    Ordering: block-specific entries first, then entries with an explicit shift, then name.
--
--    Errors (contract 0.3): 28000 NOT_AUTHENTICATED, 42501 CONTACTS_FORBIDDEN, P0002 STUDENT_NOT_FOUND.
--    Authorization is checked BEFORE existence, so an unrelated caller gets CONTACTS_FORBIDDEN for both
--    a real and a made-up student id (no existence oracle).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Leave visibility for linked parents
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "leave_requests_parent_read" ON public.leave_requests;
CREATE POLICY "leave_requests_parent_read"
  ON public.leave_requests
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = leave_requests.student_id
         AND sg.tenant_id = leave_requests.tenant_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.deleted_at IS NULL
         AND g.profile_id = (SELECT auth.uid())
         AND sg.can_view_attendance = true
    )
  );

-- ---------------------------------------------------------------------------
-- 2. fn_parent_hostel_contacts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_parent_hostel_contacts(p_student_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_student record;
  v_prop record;
  v_block_id uuid;
  v_tz text;
  v_local timestamp;
  v_time time;
  v_date date;
  v_on_duty jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in'
      USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  IF p_student_id IS NULL
     OR NOT (public.is_guardian_of_student(v_uid, p_student_id)
             OR public.is_owning_student(v_uid, p_student_id)) THEN
    RAISE EXCEPTION 'You are not allowed to view contacts for this student'
      USING ERRCODE = '42501', HINT = 'CONTACTS_FORBIDDEN';
  END IF;

  SELECT s.id, s.tenant_id, s.property_id
    INTO v_student
    FROM public.students s
   WHERE s.id = p_student_id
     AND s.deleted_at IS NULL;
  IF NOT FOUND OR v_student.property_id IS NULL THEN
    RAISE EXCEPTION 'Student not found'
      USING ERRCODE = 'P0002', HINT = 'STUDENT_NOT_FOUND';
  END IF;

  SELECT p.id, p.name, p.phone, p.email::text AS email, p.address_line_1, p.address_line_2, p.landmark,
         p.city, p.state, p.postal_code, p.timezone
    INTO v_prop
    FROM public.properties p
   WHERE p.id = v_student.property_id
     AND p.tenant_id = v_student.tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found'
      USING ERRCODE = 'P0002', HINT = 'STUDENT_NOT_FOUND';
  END IF;

  -- Current allocation block (NULL for properties without blocks or without a live allocation).
  SELECT a.block_id
    INTO v_block_id
    FROM public.allocations a
   WHERE a.student_id = v_student.id
     AND a.property_id = v_student.property_id
     AND a.deleted_at IS NULL
     AND a.status IN ('ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION', 'PENDING_PAYMENT', 'PENDING_AGREEMENT')
   ORDER BY (a.status IN ('ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION')) DESC,
            a.start_date DESC, a.created_at DESC
   LIMIT 1;

  -- Property-local clock. A bad timezone value falls back to IST instead of failing the call.
  v_tz := coalesce(nullif(btrim(v_prop.timezone), ''), 'Asia/Kolkata');
  BEGIN
    v_local := now() AT TIME ZONE v_tz;
  EXCEPTION WHEN invalid_parameter_value THEN
    v_tz := 'Asia/Kolkata';
    v_local := now() AT TIME ZONE v_tz;
  END;
  v_time := v_local::time;
  v_date := v_local::date;

  -- ROSTER
  SELECT coalesce(jsonb_agg(x.entry ORDER BY x.block_rank, x.shift_rank, x.sort_name), '[]'::jsonb)
    INTO v_on_duty
    FROM (
      SELECT jsonb_build_object(
               'name', ps.full_name,
               'phone', nullif(btrim(ps.phone), ''),
               'designation', ps.designation,
               'shift_name', ps.shift_name,
               'shift_start', to_char(ps.shift_start, 'HH24:MI'),
               'shift_end', to_char(ps.shift_end, 'HH24:MI'),
               'block_name', b.name,
               'source', 'ROSTER'
             ) AS entry,
             CASE WHEN ps.block_id IS NOT NULL THEN 0 ELSE 1 END AS block_rank,
             CASE WHEN ps.shift_start IS NOT NULL THEN 0 ELSE 1 END AS shift_rank,
             lower(ps.full_name) AS sort_name
        FROM public.property_staff ps
        LEFT JOIN public.blocks b ON b.id = ps.block_id
       WHERE ps.tenant_id = v_student.tenant_id
         AND ps.property_id = v_student.property_id
         AND ps.deleted_at IS NULL
         AND ps.status = 'ACTIVE'
         AND ps.designation = 'WARDEN'
         AND (ps.block_id IS NULL OR ps.block_id IS NOT DISTINCT FROM v_block_id)
         AND (
           ps.shift_start IS NULL
           OR ps.shift_end IS NULL
           OR ps.shift_start = ps.shift_end
           OR (ps.shift_start < ps.shift_end AND v_time >= ps.shift_start AND v_time < ps.shift_end)
           OR (ps.shift_start > ps.shift_end AND (v_time >= ps.shift_start OR v_time < ps.shift_end))
         )
         AND NOT EXISTS (
           SELECT 1
             FROM public.property_staff_attendance psa
            WHERE psa.staff_id = ps.id
              AND psa.attendance_date = v_date
              AND psa.status IN ('ABSENT', 'ON_LEAVE')
         )
       ORDER BY block_rank, shift_rank, sort_name
       LIMIT 5
    ) x;

  -- ROLE fallback (no phone, by design).
  IF jsonb_array_length(v_on_duty) = 0 THEN
    SELECT coalesce(jsonb_agg(x.entry ORDER BY x.block_rank, x.sort_name), '[]'::jsonb)
      INTO v_on_duty
      FROM (
        SELECT d.entry, d.block_rank, d.sort_name
          FROM (
            -- One entry per warden: their block-specific assignment wins over a property-wide one.
            SELECT DISTINCT ON (ra.user_id)
                   jsonb_build_object(
                     'name', coalesce(nullif(btrim(pr.full_name), ''), 'Warden'),
                     'phone', NULL,
                     'designation', 'WARDEN',
                     'shift_name', NULL,
                     'shift_start', NULL,
                     'shift_end', NULL,
                     'block_name', b.name,
                     'source', 'ROLE'
                   ) AS entry,
                   CASE WHEN ra.block_id IS NOT NULL THEN 0 ELSE 1 END AS block_rank,
                   lower(coalesce(pr.full_name, '')) AS sort_name
              FROM public.role_assignments ra
              JOIN public.profiles pr ON pr.id = ra.user_id
              LEFT JOIN public.blocks b ON b.id = ra.block_id
             WHERE ra.tenant_id = v_student.tenant_id
               AND ra.role = 'WARDEN'
               AND ra.is_active = true
               AND ra.revoked_at IS NULL
               AND ra.property_id = v_student.property_id
               AND (ra.block_id IS NULL OR ra.block_id IS NOT DISTINCT FROM v_block_id)
               AND coalesce(pr.status, 'ACTIVE') = 'ACTIVE'
             ORDER BY ra.user_id, (ra.block_id IS NULL)
          ) d
         ORDER BY d.block_rank, d.sort_name
         LIMIT 5
      ) x;
  END IF;

  RETURN jsonb_build_object(
    'property', jsonb_build_object(
      'id', v_prop.id,
      'name', v_prop.name,
      'phone', nullif(btrim(v_prop.phone), ''),
      'email', nullif(btrim(v_prop.email), ''),
      'address', jsonb_build_object(
        'line1', v_prop.address_line_1,
        'line2', v_prop.address_line_2,
        'landmark', v_prop.landmark,
        'city', v_prop.city,
        'state', v_prop.state,
        'postal_code', v_prop.postal_code
      ),
      'timezone', v_tz
    ),
    'on_duty', v_on_duty,
    'generated_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_parent_hostel_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_parent_hostel_contacts(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_parent_hostel_contacts(uuid) IS
  'B15: office contact + up to 5 on-duty wardens (ROSTER from property_staff, else ROLE with no phone) for a linked guardian or the student.';

INSERT INTO public.backend_capabilities (key) VALUES ('B15') ON CONFLICT DO NOTHING;
