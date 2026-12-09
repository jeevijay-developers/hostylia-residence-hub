-- =============================================================================
-- Web query patterns (audit workstream D2, 2026-12-09). Deploy after 20261208092700 (private helpers).
--
-- The web app computed several screens by downloading whole tables into a server function or the
-- browser and counting in JS (and some of those reads were silently cut off at PostgREST's 1000-row
-- max_rows). This migration moves that work into SQL. Every function either runs as the caller
-- (SECURITY INVOKER, so the existing RLS policies decide what is counted) or is SECURITY DEFINER with an
-- explicit caller check that mirrors the RLS policies of the rows it reads. The web keeps its old code
-- path as a fallback while this is undeployed (PGRST202 / 42883).
--
--   1. Phone-lookup indexes for sign-in (guardians / students by normalize_phone(phone), all tenants).
--      fn_post_login_link (20261208092100) and fn_pending_role_hint (below) filter on exactly
--      public.normalize_phone(phone) = <normalized phone> AND deleted_at IS NULL across every tenant;
--      the only phone indexes so far lead with tenant_id, so each sign-in seq-scanned both tables.
--   2. fn_pending_role_hint(p_user_id)       service_role: "is this login's phone a student's or a
--                                             guardian's?" for the post-login "pending" screen, instead of
--                                             the web reading every student and guardian phone of every
--                                             tenant (truncated at 1000 rows).
--   3. fn_collection_totals(...)              accountant dashboard Today / This week / This month
--                                             captured-payment totals (was an unpaged read, truncated at
--                                             1000 payments). SECURITY INVOKER: payments RLS applies.
--      + idx_payments_property_paid_at        (property_id, paid_at) for captured payments.
--   4. fn_my_attendance_scope(p_property_id)  the caller's attendance rights per block in one call
--                                             (was 1 + 4 x (blocks + 1) RPC round trips per request).
--   5. fn_attendance_day_roster               re-created with floor / room filters, room-number search,
--                                             LIKE-escaped search, marks limited to the rows the caller may
--                                             read (att_warden_select), and per-row write_block_id /
--                                             can_mark / can_clear, so the web roster and summary can page
--                                             on the server instead of re-reading the whole property.
--   6. fn_attendance_daily_counts(...)        one row per day (attended / absent / on_leave) for the trend,
--                                             window and 30-day average, from the same one-mark-per-student-
--                                             per-day rule, limited to the marks the caller may read.
--   7. fn_my_conversations(...)               the signed-in user's conversations, newest first, with the
--                                             last message and the unread count per conversation
--                                             (SECURITY INVOKER: conversation / message RLS applies).
--   8. backend_capabilities 'WQ1'.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Phone-lookup indexes
-- ---------------------------------------------------------------------------
-- No `phone IS NOT NULL` / `profile_id IS NULL` predicate: the planner can only use a partial index whose
-- predicate the query implies, and fn_post_login_link's queries only state deleted_at IS NULL (the
-- D-TAKEOVER loop also reads rows WITH a profile_id).
CREATE INDEX IF NOT EXISTS idx_guardians_phone_norm
  ON public.guardians (public.normalize_phone(phone))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_students_phone_norm
  ON public.students (public.normalize_phone(phone))
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- 2. fn_pending_role_hint
-- ---------------------------------------------------------------------------
-- Same rule as the web inferPendingRole it replaces: the login's auth phone (auth.users.phone), matched on
-- the last 10 digits (normalize_phone == phoneNumbersMatch), against every non-deleted student first, then
-- every non-deleted guardian. Returns 'student', 'parent' or NULL. Only a boolean-like hint about the
-- caller's own number leaves the database; nothing is linked or changed.
-- service_role only (the web calls it from the post-login server function with the admin client). The
-- body also refuses a signed-in caller asking about another user, in case a grant is ever widened.
CREATE OR REPLACE FUNCTION public.fn_pending_role_hint(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_phone text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_caller IS NOT NULL AND v_caller <> p_user_id THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501', HINT = 'PENDING_ROLE_FORBIDDEN';
  END IF;

  SELECT public.normalize_phone(u.phone) INTO v_phone FROM auth.users u WHERE u.id = p_user_id;
  IF v_phone IS NULL THEN
    RETURN NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.students s
     WHERE s.deleted_at IS NULL AND public.normalize_phone(s.phone) = v_phone
  ) THEN
    RETURN 'student';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.guardians g
     WHERE g.deleted_at IS NULL AND public.normalize_phone(g.phone) = v_phone
  ) THEN
    RETURN 'parent';
  END IF;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_pending_role_hint(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pending_role_hint(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. fn_collection_totals (+ index)
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_payments_property_paid_at
  ON public.payments (property_id, paid_at)
  WHERE status = 'CAPTURED';

-- Captured, non-simulated payments of the property since each cut-off (the boundaries are the caller's
-- local start of today / of the week / of the month, sent by the client exactly as the old JS computed
-- them). Exact integer paise. SECURITY INVOKER: the payments RLS policies (payments_staff_select /
-- payments_student_read) decide which rows are summed, exactly as the direct table read did.
CREATE OR REPLACE FUNCTION public.fn_collection_totals(
  p_property_id uuid,
  p_today_start timestamptz,
  p_week_start timestamptz,
  p_month_start timestamptz
)
RETURNS TABLE(today_paise bigint, week_paise bigint, month_paise bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT coalesce(sum(p.amount_paise) FILTER (WHERE p.paid_at >= p_today_start), 0)::bigint,
         coalesce(sum(p.amount_paise) FILTER (WHERE p.paid_at >= p_week_start), 0)::bigint,
         coalesce(sum(p.amount_paise) FILTER (WHERE p.paid_at >= p_month_start), 0)::bigint
    FROM public.payments p
   WHERE p.property_id = p_property_id
     AND p.status = 'CAPTURED'
     AND (p.provider IS NULL OR p.provider <> 'simulated')
     AND p.paid_at >= LEAST(p_week_start, p_month_start)
$$;

REVOKE ALL ON FUNCTION public.fn_collection_totals(uuid, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_collection_totals(uuid, timestamptz, timestamptz, timestamptz)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. fn_my_attendance_scope
-- ---------------------------------------------------------------------------
-- The caller's own attendance rights on the property: Hostel Admin = every verb everywhere (the
-- att_admin_all policy; Super Admin has no attendance policy, so no admin shortcut here either);
-- otherwise private.can_{view,create,edit,delete}_attendance for "no block" and for each live block (the
-- same checks the att_warden_* policies run). Only blocks where at least one right is true are
-- listed: the web resolves a block missing from the list to the "no block" answer, which for such a block
-- is the same (all false for a block-scoped Warden; the property-wide answer otherwise), and a caller with
-- no rights learns no block ids. Only ever about auth.uid().
CREATE OR REPLACE FUNCTION public.fn_my_attendance_scope(p_property_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_blocks jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Property not found' USING ERRCODE = 'P0002', HINT = 'PROPERTY_NOT_FOUND';
  END IF;

  IF private.is_hostel_admin(v_uid, v_tenant, p_property_id) THEN
    RETURN jsonb_build_object(
      'is_admin', true,
      'unassigned', jsonb_build_object('view', true, 'create', true, 'edit', true, 'delete', true),
      'blocks', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'view', r.v, 'create', r.c, 'edit', r.e, 'delete', r.d)
                            ORDER BY r.id), '[]'::jsonb)
    INTO v_blocks
    FROM (
      SELECT b.id,
             private.can_view_attendance(v_uid, v_tenant, p_property_id, b.id) AS v,
             private.can_create_attendance(v_uid, v_tenant, p_property_id, b.id) AS c,
             private.can_edit_attendance(v_uid, v_tenant, p_property_id, b.id) AS e,
             private.can_delete_attendance(v_uid, v_tenant, p_property_id, b.id) AS d
        FROM public.blocks b
       WHERE b.property_id = p_property_id AND b.deleted_at IS NULL
    ) r
   WHERE r.v OR r.c OR r.e OR r.d;

  RETURN jsonb_build_object(
    'is_admin', false,
    'unassigned', jsonb_build_object(
      'view', coalesce(private.can_view_attendance(v_uid, v_tenant, p_property_id, NULL), false),
      'create', coalesce(private.can_create_attendance(v_uid, v_tenant, p_property_id, NULL), false),
      'edit', coalesce(private.can_edit_attendance(v_uid, v_tenant, p_property_id, NULL), false),
      'delete', coalesce(private.can_delete_attendance(v_uid, v_tenant, p_property_id, NULL), false)),
    'blocks', v_blocks);
END $$;

REVOKE ALL ON FUNCTION public.fn_my_attendance_scope(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_attendance_scope(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. fn_attendance_day_roster (re-created with two more trailing parameters)
-- ---------------------------------------------------------------------------
-- 20261208092100 version: (p_property_id, p_date, p_block_id, p_search, p_status, p_limit, p_offset).
-- Arguments cannot be added with CREATE OR REPLACE, and keeping both would make every 7-argument call
-- ambiguous, so the old one is dropped. p_floor_id / p_room_id are appended with DEFAULT NULL, so every
-- existing positional or named call keeps working unchanged.
--
-- Same population, stay and precedence as before (and as web dayStatuses / mobile buildDayRows):
--   residents = ACTIVE, non-deleted students of the property; stay = the ACTIVE bed-holding allocation,
--   else another bed-holding one; status = ON_LEAVE (approved leave covers the day) > OUT_PASS
--   (fn_students_on_out_pass) > the day's saved mark (DAILY preferred, else latest) > NOT_MARKED.
-- Rights, as the web workspace resolves them: rights(block) = Hostel Admin (att_admin_all): everything;
-- a live block of the property: can_*_attendance(.., block); no block or a block that is not a live
-- block of the property: can_*_attendance(.., NULL).
--   residents     = only when the caller may read the property's students rows (admin,
--                   can_view_students, or the accountant granted-read rule); otherwise none
--   out pass      = only when the caller may read gate passes and gate events (admin, or
--                   can_view_gate_passes AND can_manage_gate_events); otherwise no OUT_PASS
--   visible row   = rights(stay block).view
--   mark          = the day's mark, from the rows the caller may read (admin, or
--                   can_view_attendance(.., mark.block_id) - the att_warden_select policy)
--   write_block_id = NULL for a property-wide grant (create AND edit on "no block"), else the stay block
--   can_mark      = rights(write_block_id).create AND (no mark OR (rights(write_block_id).edit AND
--                   rights(mark.block_id).edit))
--   can_clear     = mark AND rights(mark.block_id).delete
-- Filters: p_block_id (stay block), p_floor_id, p_room_id, p_search (name, admission number or room
-- number; LIKE wildcards in the term are matched literally), p_status (a day status).
-- counts = every day status over the block / floor / room / search filtered set (before p_status);
-- total = rows after p_status; rows = one page (limit 1..1000, default 200), ordered by full_name, id.
DROP FUNCTION IF EXISTS public.fn_attendance_day_roster(uuid, date, uuid, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.fn_attendance_day_roster(
  p_property_id uuid,
  p_date date,
  p_block_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0,
  p_floor_id uuid DEFAULT NULL,
  p_room_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_admin boolean;
  v_u_view boolean := false;
  v_u_create boolean := false;
  v_u_edit boolean := false;
  v_u_delete boolean := false;
  v_live_blocks uuid[] := ARRAY[]::uuid[];
  v_view_blocks uuid[] := ARRAY[]::uuid[];
  v_create_blocks uuid[] := ARRAY[]::uuid[];
  v_edit_blocks uuid[] := ARRAY[]::uuid[];
  v_delete_blocks uuid[] := ARRAY[]::uuid[];
  v_writes_with_block boolean;
  v_students_view boolean;
  v_gate_view boolean;
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
  v_like text;
  v_limit integer := LEAST(GREATEST(coalesce(p_limit, 200), 1), 1000);
  v_offset integer := GREATEST(coalesce(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'A date is required' USING ERRCODE = '22023', HINT = 'ATTENDANCE_DATE_REQUIRED';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'OUT_PASS', 'NOT_MARKED') THEN
    RAISE EXCEPTION 'Unknown status filter' USING ERRCODE = '22023', HINT = 'ATTENDANCE_STATUS_INVALID';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Property not found' USING ERRCODE = 'P0002', HINT = 'PROPERTY_NOT_FOUND';
  END IF;

  v_admin := private.is_hostel_admin(v_uid, v_tenant, p_property_id);
  IF NOT v_admin THEN
    v_u_view := coalesce(private.can_view_attendance(v_uid, v_tenant, p_property_id, NULL), false);
    v_u_create := coalesce(private.can_create_attendance(v_uid, v_tenant, p_property_id, NULL), false);
    v_u_edit := coalesce(private.can_edit_attendance(v_uid, v_tenant, p_property_id, NULL), false);
    v_u_delete := coalesce(private.can_delete_attendance(v_uid, v_tenant, p_property_id, NULL), false);
    SELECT coalesce(array_agg(r.id), ARRAY[]::uuid[]),
           coalesce(array_agg(r.id) FILTER (WHERE r.v), ARRAY[]::uuid[]),
           coalesce(array_agg(r.id) FILTER (WHERE r.c), ARRAY[]::uuid[]),
           coalesce(array_agg(r.id) FILTER (WHERE r.e), ARRAY[]::uuid[]),
           coalesce(array_agg(r.id) FILTER (WHERE r.d), ARRAY[]::uuid[])
      INTO v_live_blocks, v_view_blocks, v_create_blocks, v_edit_blocks, v_delete_blocks
      FROM (
        SELECT b.id,
               coalesce(private.can_view_attendance(v_uid, v_tenant, p_property_id, b.id), false) AS v,
               coalesce(private.can_create_attendance(v_uid, v_tenant, p_property_id, b.id), false) AS c,
               coalesce(private.can_edit_attendance(v_uid, v_tenant, p_property_id, b.id), false) AS e,
               coalesce(private.can_delete_attendance(v_uid, v_tenant, p_property_id, b.id), false) AS d
          FROM public.blocks b
         WHERE b.property_id = p_property_id AND b.deleted_at IS NULL
      ) r;
    IF NOT v_u_view AND cardinality(v_view_blocks) = 0 THEN
      RAISE EXCEPTION 'You cannot view attendance for this property' USING ERRCODE = '42501',
        HINT = 'ATTENDANCE_FORBIDDEN';
    END IF;
  END IF;
  v_writes_with_block := NOT v_admin AND NOT (v_u_create AND v_u_edit);

  -- Resident identity and out-pass details are not implied by attendance rights. The roster lists only
  -- students the caller could read from public.students itself ("students warden read" =
  -- can_view_students, "students accountant granted read"; admins via "students admin write"), and
  -- shows out passes only to a caller who could read them through fn_students_on_out_pass under RLS
  -- (gp_warden_select = can_view_gate_passes, ge_warden_read = can_manage_gate_events). A Warden given
  -- attendance_view without students_view therefore gets an empty roster, and one without gate-pass
  -- rights sees no OUT_PASS rows, exactly as the earlier RLS-scoped table reads behaved.
  v_students_view := v_admin
    OR coalesce(private.can_view_students(v_uid, v_tenant, p_property_id), false)
    OR coalesce(public.fn_accountant_reads_student_rows(v_tenant, p_property_id), false);
  v_gate_view := v_admin
    OR (coalesce(private.can_view_gate_passes(v_uid, v_tenant, p_property_id), false)
        AND coalesce(private.can_manage_gate_events(v_uid, v_tenant, p_property_id), false));

  IF v_term IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH residents AS (
    SELECT s.id, s.full_name, s.admission_number, s.photo_path,
           st.room_id, st.block_id, st.floor_id, st.bed_id
      FROM public.students s
      LEFT JOIN LATERAL (
        SELECT a.room_id, a.block_id, a.floor_id, a.bed_id
          FROM public.allocations a
         WHERE a.student_id = s.id AND a.deleted_at IS NULL
           AND a.status IN ('PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION')
         ORDER BY (a.status = 'ACTIVE') DESC, a.created_at DESC
         LIMIT 1
      ) st ON true
     WHERE v_students_view
       AND s.property_id = p_property_id
       AND s.tenant_id = v_tenant
       AND s.status = 'ACTIVE'
       AND s.deleted_at IS NULL
  ),
  visible AS (
    SELECT r.* FROM residents r
      LEFT JOIN public.rooms rm ON rm.id = r.room_id
     WHERE (v_admin
            OR CASE WHEN r.block_id IS NOT NULL AND r.block_id = ANY (v_live_blocks)
                    THEN r.block_id = ANY (v_view_blocks) ELSE v_u_view END)
       AND (p_block_id IS NULL OR r.block_id = p_block_id)
       AND (p_floor_id IS NULL OR r.floor_id = p_floor_id)
       AND (p_room_id IS NULL OR r.room_id = p_room_id)
       AND (v_like IS NULL
            OR r.full_name ILIKE v_like
            OR r.admission_number ILIKE v_like
            OR coalesce(rm.room_number, '') ILIKE v_like)
  ),
  marks_raw AS (
    SELECT at.student_id, at.id, at.status, at.session, at.notes, at.marked_at, at.block_id
      FROM public.attendance at
     WHERE at.property_id = p_property_id AND at.attendance_date = p_date
       AND at.student_id IN (SELECT v.id FROM visible v)
  ),
  mark_blocks AS (
    SELECT mb.block_id,
           (v_admin OR coalesce(private.can_view_attendance(v_uid, v_tenant, p_property_id, mb.block_id), false)) AS readable
      FROM (SELECT DISTINCT mr.block_id FROM marks_raw mr) mb
  ),
  marks AS (
    SELECT DISTINCT ON (mr.student_id) mr.*
      FROM marks_raw mr
      JOIN mark_blocks mb ON mb.block_id IS NOT DISTINCT FROM mr.block_id AND mb.readable
     ORDER BY mr.student_id, (mr.session = 'DAILY') DESC, mr.marked_at DESC
  ),
  on_leave AS (
    SELECT DISTINCT lr.student_id
      FROM public.leave_requests lr
     WHERE lr.property_id = p_property_id AND lr.status = 'APPROVED'
       AND lr.start_date <= p_date AND lr.end_date >= p_date
  ),
  out_pass AS (
    SELECT DISTINCT ON (op.student_id) op.* FROM public.fn_students_on_out_pass(p_property_id, p_date) op
     WHERE v_gate_view
     ORDER BY op.student_id, op.out_at DESC
  ),
  day_rows AS (
    SELECT v.*, m.id AS mark_id, m.status AS mark_status, m.session AS mark_session, m.notes AS mark_notes,
           m.marked_at AS mark_marked_at, m.block_id AS mark_block_id,
           (l.student_id IS NOT NULL) AS on_leave,
           o.pass_number, o.out_at, o.expected_in_at, o.is_overdue,
           CASE WHEN l.student_id IS NOT NULL THEN 'ON_LEAVE'
                WHEN o.student_id IS NOT NULL THEN 'OUT_PASS'
                WHEN m.status IN ('PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'OUT_PASS', 'NOT_MARKED') THEN m.status
                ELSE 'NOT_MARKED' END AS day_status
      FROM visible v
      LEFT JOIN marks m ON m.student_id = v.id
      LEFT JOIN on_leave l ON l.student_id = v.id
      LEFT JOIN out_pass o ON o.student_id = v.id
  ),
  filtered AS (
    SELECT * FROM day_rows d WHERE p_status IS NULL OR d.day_status = p_status
  ),
  page AS (
    SELECT f.* FROM filtered f ORDER BY f.full_name, f.id LIMIT v_limit OFFSET v_offset
  ),
  page_rights AS (
    SELECT pg.*,
           w.write_block_id,
           -- rights(write_block_id)
           (v_admin OR CASE WHEN w.write_block_id IS NOT NULL AND w.write_block_id = ANY (v_live_blocks)
                            THEN w.write_block_id = ANY (v_create_blocks) ELSE v_u_create END) AS w_create,
           (v_admin OR CASE WHEN w.write_block_id IS NOT NULL AND w.write_block_id = ANY (v_live_blocks)
                            THEN w.write_block_id = ANY (v_edit_blocks) ELSE v_u_edit END) AS w_edit,
           -- rights(mark.block_id)
           (v_admin OR CASE WHEN pg.mark_block_id IS NOT NULL AND pg.mark_block_id = ANY (v_live_blocks)
                            THEN pg.mark_block_id = ANY (v_edit_blocks) ELSE v_u_edit END) AS m_edit,
           (v_admin OR CASE WHEN pg.mark_block_id IS NOT NULL AND pg.mark_block_id = ANY (v_live_blocks)
                            THEN pg.mark_block_id = ANY (v_delete_blocks) ELSE v_u_delete END) AS m_delete
      FROM page pg
      CROSS JOIN LATERAL (
        SELECT CASE WHEN v_writes_with_block THEN pg.block_id ELSE NULL::uuid END AS write_block_id
      ) w
  )
  SELECT jsonb_build_object(
    'date', p_date,
    'total', (SELECT count(*) FROM filtered),
    'counts', (SELECT jsonb_build_object(
                 'PRESENT', count(*) FILTER (WHERE day_status = 'PRESENT'),
                 'LATE', count(*) FILTER (WHERE day_status = 'LATE'),
                 'ABSENT', count(*) FILTER (WHERE day_status = 'ABSENT'),
                 'ON_LEAVE', count(*) FILTER (WHERE day_status = 'ON_LEAVE'),
                 'OUT_PASS', count(*) FILTER (WHERE day_status = 'OUT_PASS'),
                 'NOT_MARKED', count(*) FILTER (WHERE day_status = 'NOT_MARKED'))
                 FROM day_rows),
    'limit', v_limit,
    'offset', v_offset,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'student_id', pr.id,
               'full_name', pr.full_name,
               'admission_number', pr.admission_number,
               'photo_path', pr.photo_path,
               'block_id', pr.block_id,
               'block_name', bl.name,
               'floor_id', pr.floor_id,
               'floor_name', fl.name,
               'room_id', pr.room_id,
               'room_number', rm.room_number,
               'bed_code', bd.code,
               'status', pr.day_status,
               'on_leave', pr.on_leave,
               'out_pass', CASE WHEN pr.pass_number IS NULL AND pr.out_at IS NULL THEN NULL ELSE jsonb_build_object(
                             'pass_number', pr.pass_number, 'out_at', pr.out_at,
                             'expected_in_at', pr.expected_in_at, 'is_overdue', pr.is_overdue) END,
               'mark', CASE WHEN pr.mark_id IS NULL THEN NULL ELSE jsonb_build_object(
                         'id', pr.mark_id, 'status', pr.mark_status, 'session', pr.mark_session,
                         'notes', pr.mark_notes, 'marked_at', pr.mark_marked_at, 'block_id', pr.mark_block_id) END,
               'write_block_id', pr.write_block_id,
               'can_mark', (pr.w_create AND (pr.mark_id IS NULL OR (pr.w_edit AND pr.m_edit))),
               'can_clear', (pr.mark_id IS NOT NULL AND pr.m_delete)
             ) ORDER BY pr.full_name, pr.id)
        FROM page_rights pr
        LEFT JOIN public.blocks bl ON bl.id = pr.block_id
        LEFT JOIN public.floors fl ON fl.id = pr.floor_id
        LEFT JOIN public.rooms rm ON rm.id = pr.room_id
        LEFT JOIN public.beds bd ON bd.id = pr.bed_id
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.fn_attendance_day_roster(uuid, date, uuid, text, text, integer, integer, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_attendance_day_roster(uuid, date, uuid, text, text, integer, integer, uuid, uuid)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. fn_attendance_daily_counts
-- ---------------------------------------------------------------------------
-- One row per property-local date in [p_from, p_to] that has at least one readable mark: one status per
-- student per day (the DAILY session, else the latest-marked row - web onePerStudentDay), then
--   attended = PRESENT + LATE, absent = ABSENT, on_leave = ON_LEAVE.
-- Only marks the caller may read are counted, the same rows the RLS-scoped table read returned to staff:
-- a Hostel Admin of the property reads every mark (att_admin_all; Super Admin has no attendance
-- policy, so none here either); anyone else the marks whose block they may view
-- (can_view_attendance(.., mark.block_id), the att_warden_select policy). A caller with no such right
-- gets no rows (what the table read gave them). At most 367 days per call.
CREATE OR REPLACE FUNCTION public.fn_attendance_daily_counts(p_property_id uuid, p_from date, p_to date)
RETURNS TABLE(att_date date, attended bigint, absent bigint, on_leave bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_admin boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    RAISE EXCEPTION 'A valid date range is required' USING ERRCODE = '22023', HINT = 'ATTENDANCE_RANGE_INVALID';
  END IF;
  IF p_to - p_from > 366 THEN
    RAISE EXCEPTION 'Pick a shorter period' USING ERRCODE = '22023', HINT = 'ATTENDANCE_RANGE_TOO_LARGE';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL THEN
    RETURN;
  END IF;
  v_admin := private.is_hostel_admin(v_uid, v_tenant, p_property_id);

  RETURN QUERY
  WITH marks AS (
    SELECT at.student_id, at.attendance_date AS d, at.session, at.status, at.marked_at, at.block_id
      FROM public.attendance at
     WHERE at.property_id = p_property_id
       AND at.attendance_date BETWEEN p_from AND p_to
  ),
  readable AS (
    SELECT mb.block_id,
           (v_admin OR coalesce(private.can_view_attendance(v_uid, v_tenant, p_property_id, mb.block_id), false)) AS ok
      FROM (SELECT DISTINCT m.block_id FROM marks m) mb
  ),
  one AS (
    SELECT DISTINCT ON (m.student_id, m.d) m.d, m.status
      FROM marks m
      JOIN readable r ON r.block_id IS NOT DISTINCT FROM m.block_id AND r.ok
     ORDER BY m.student_id, m.d, (m.session = 'DAILY') DESC, m.marked_at DESC
  )
  SELECT o.d,
         count(*) FILTER (WHERE o.status IN ('PRESENT', 'LATE')),
         count(*) FILTER (WHERE o.status = 'ABSENT'),
         count(*) FILTER (WHERE o.status = 'ON_LEAVE')
    FROM one o
   GROUP BY o.d
   ORDER BY o.d;
END $$;

REVOKE ALL ON FUNCTION public.fn_attendance_daily_counts(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_attendance_daily_counts(uuid, date, date) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. fn_my_conversations
-- ---------------------------------------------------------------------------
-- The signed-in user's open conversations of one type, newest activity first, at most p_limit (1..500,
-- default 50). last_activity_at = the later of conversations.updated_at and the newest message: the
-- messages_bump_conversation trigger (bump_conversation_updated_at) runs as the sender, and a parent has
-- no UPDATE right on conversations, so a parent's message does not move updated_at; ordering by
-- updated_at alone would push a busy parent thread out of the first page. Per conversation: the latest
-- message that has a body (the list preview) and the number of messages from anyone else newer than the
-- caller's last_read_at (counted up to 100; the UI shows "9+"). SECURITY INVOKER:
-- conversation_participants / conversations / messages / students RLS apply exactly as for the direct
-- reads it replaces (the student name is NULL when the caller cannot read that student). The page is
-- chosen first (one messages_conversation_sent_idx probe per conversation for the activity time), so the
-- preview and unread look-ups run only for the returned rows.
CREATE OR REPLACE FUNCTION public.fn_my_conversations(
  p_conversation_type text DEFAULT 'PARENT_WARDEN',
  p_limit integer DEFAULT 50
)
RETURNS TABLE(
  conversation_id uuid,
  last_read_at timestamptz,
  updated_at timestamptz,
  last_activity_at timestamptz,
  student_id uuid,
  student_full_name text,
  last_message_body text,
  last_message_at timestamptz,
  unread_count integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH page AS MATERIALIZED (
    SELECT cp.conversation_id AS cid, cp.last_read_at AS read_at, c.updated_at AS upd, c.student_id AS sid,
           GREATEST(c.updated_at, newest.sent_at) AS activity
      FROM public.conversation_participants cp
      JOIN public.conversations c ON c.id = cp.conversation_id
      LEFT JOIN LATERAL (
        SELECT m.sent_at
          FROM public.messages m
         WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
         ORDER BY m.sent_at DESC
         LIMIT 1
      ) newest ON true
     WHERE cp.user_id = (SELECT auth.uid())
       AND cp.left_at IS NULL
       AND c.conversation_type = p_conversation_type
       AND c.status = 'OPEN'
     ORDER BY GREATEST(c.updated_at, newest.sent_at) DESC, c.id DESC
     LIMIT LEAST(GREATEST(coalesce(p_limit, 50), 1), 500)
  )
  SELECT pg.cid, pg.read_at, pg.upd, pg.activity, pg.sid, s.full_name::text, lm.body, lm.sent_at,
         coalesce(un.n, 0)::integer
    FROM page pg
    LEFT JOIN public.students s ON s.id = pg.sid
    LEFT JOIN LATERAL (
      SELECT m.body, m.sent_at
        FROM public.messages m
       WHERE m.conversation_id = pg.cid AND m.deleted_at IS NULL AND m.body IS NOT NULL
       ORDER BY m.sent_at DESC
       LIMIT 1
    ) lm ON true
    LEFT JOIN LATERAL (
      SELECT count(*) AS n
        FROM (
          SELECT 1
            FROM public.messages m
           WHERE m.conversation_id = pg.cid
             AND m.deleted_at IS NULL
             AND m.sender_user_id IS DISTINCT FROM (SELECT auth.uid())
             AND (pg.read_at IS NULL OR m.sent_at > pg.read_at)
           LIMIT 100
        ) x
    ) un ON true
   ORDER BY pg.activity DESC, pg.cid DESC
$$;

REVOKE ALL ON FUNCTION public.fn_my_conversations(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_conversations(text, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Capability flag
-- ---------------------------------------------------------------------------
INSERT INTO public.backend_capabilities (key) VALUES ('WQ1') ON CONFLICT DO NOTHING;
