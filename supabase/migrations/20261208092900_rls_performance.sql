-- =============================================================================
-- RLS performance (production audit, 2026-12-09). Deploy after 20261208092800.
--
-- A performance change only: every policy keeps exactly the rows it allowed before (proof notes per
-- section). The equivalence tests are the "RLS-PERF" blocks written with this migration; they must be
-- merged into supabase/tests/rls_tests.sql together with it (until then they exist only beside it).
--
--   1. Indexes for hot filters / sorts and for the new set-based helpers (audit findings 10, 11).
--   2. Set-based RLS helpers (finding 3). The hot tables (students, attendance, invoices, payments,
--      complaints, gate_passes, allocations, gate_events, messages, conversations,
--      conversation_participants) called a SECURITY DEFINER helper with row columns on every row
--      (~0.25 ms per row measured), and the parent branches expanded the nested guardians /
--      student_guardians RLS into every plan. The SELECT-side branches now test membership in a set
--      computed ONCE per statement (hashed SubPlan): `tenant_id IN (SELECT private.rls_my_...(...))`.
--      Each set is built by enumerating the caller's own candidate keys and asking the very same helper
--      the policy used before, so helper changes (e.g. 20261209090100 PRM1) still apply unchanged.
--      The helpers the sets call carry a COMMENT stating the body shape this depends on.
--   3. Duplicate "students admin read" dropped: "students admin write" (FOR ALL, same roles, identical
--      USING) already grants the same SELECT rows (finding 37).
--   4. complaint-media / receipts storage checks: the uuid::text = folder comparison could not use the
--      primary key, so every object check scanned complaints / payments across all tenants. A typed
--      equality through public.try_uuid is added in front; the text equality stays, so the accepted
--      object names are exactly the same (finding 13).
--   5. Mechanical initPlan rewrite of every policy in public and storage (findings 14, 9):
--      auth.uid() / auth.jwt() / auth.role() become (SELECT auth.<fn>()) and helpers whose only argument
--      is the caller (private.is_super_admin(auth.uid()), is_student_kyc_verified, can_student_view_mess,
--      can_student_view_notices) become (SELECT private.<fn>((SELECT auth.uid()))), so each runs once per
--      statement instead of once per row. Asserted per policy: the referenced objects (pg_depend) and
--      the auth.* call count are unchanged, and the expression differs only by those wrappers.
--
-- ALTER POLICY takes an ACCESS EXCLUSIVE lock on each table for the rest of the transaction: deploy in a
-- quiet window. lock_timeout makes the migration fail fast (and roll back) instead of queueing every
-- request behind a long-running query; re-run it when that happens.
-- realtime.* policies are out of scope.
-- =============================================================================

SELECT set_config('lock_timeout', '15s', true);

-- -----------------------------------------------------------------------------
-- 1. Indexes (tables are small today, so plain CREATE INDEX inside the migration transaction is fine;
--    on a large table run the same statement as CREATE INDEX CONCURRENTLY by hand first).
-- -----------------------------------------------------------------------------
-- Guard scan path: gate_events by pass + direction, newest first (mobile staff gate mutations, parent
-- pass detail).
CREATE INDEX IF NOT EXISTS idx_gate_events_pass_dir_time
  ON public.gate_events (gate_pass_id, direction, event_at DESC)
  WHERE gate_pass_id IS NOT NULL;
-- Complaint thread (polled), realtime filter complaint_id=eq.X, FK cascade from complaints.
CREATE INDEX IF NOT EXISTS idx_complaint_comments_complaint_created
  ON public.complaint_comments (complaint_id, created_at);
-- Property complaint activity (property_id, ORDER BY created_at).
CREATE INDEX IF NOT EXISTS idx_complaint_comments_property_created
  ON public.complaint_comments (property_id, created_at DESC);
-- Role resolution / post-login (user_id + status) and the property_assets_read_own_tenant storage policy.
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user_status
  ON public.tenant_memberships (user_id, status);
-- Student detail: deposit ledger and refund history by student, newest first.
CREATE INDEX IF NOT EXISTS idx_deposit_ledger_student_created
  ON public.deposit_ledger_entries (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refunds_student_initiated
  ON public.refunds (student_id, initiated_at DESC);
-- Paginated / "latest N" property lists, so the scan can stop after the page instead of evaluating RLS
-- on every row of the property. (payments by paid_at for CAPTURED rows: idx_payments_property_paid_at,
-- 20261208093100.)
CREATE INDEX IF NOT EXISTS idx_payments_property_created_at
  ON public.payments (property_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_property_issue_date
  ON public.invoices (property_id, issue_date DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_property_created_at
  ON public.invoices (property_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_refunds_property_initiated_at
  ON public.refunds (property_id, initiated_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_property_created_at
  ON public.complaints (property_id, created_at DESC)
  WHERE deleted_at IS NULL;
-- private.rls_my_student_ids looks students up by profile_id including archived rows (exactly like
-- is_owning_student); uniq_students_profile only covers live rows.
CREATE INDEX IF NOT EXISTS idx_students_profile_id
  ON public.students (profile_id)
  WHERE profile_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Set-based RLS helpers (private: not reachable over the Data API)
-- -----------------------------------------------------------------------------
-- Each helper takes NO user id: it reads auth.uid() itself and returns only the caller's own keys, so it
-- cannot be used to ask about anyone else. SECURITY DEFINER because, like the per-row helpers they call,
-- they must read role_assignments / students / guardians rows that the caller's own RLS may hide.
-- An unknown _helper name returns no rows.
--
-- Why `key IN (set)` equals the old per-row call H(auth.uid(), <row columns>):
--   * Each set is { candidate c built from the caller's own rows : H(auth.uid(), c) }, i.e. the SAME
--     helper evaluated on candidate keys. So a row in the set satisfied H before.
--   * Completeness: every helper used below can only be true for a key that appears in the caller's own
--     rows: is_owning_student => students.profile_id = caller; the guardian helpers => a
--     student_guardians link to a guardians row with profile_id = caller; can_access_conversation =>
--     a conversation_participants row with user_id = caller AND left_at IS NULL; the staff helpers =>
--     EXISTS (role_assignments ra WHERE ra.user_id = caller AND ra.tenant_id = T
--             AND (ra.property_id IS NULL OR ra.property_id = P) [AND (ra.block_id IS NULL OR ra.block_id = B)]
--             AND <condition on ra and constants only>).
--     For that last shape, an assignment with property_id NULL makes H(T, NULL) true and H(T, P) true for
--     EVERY P, and a property-specific one makes H(T, P) true for its own P only; hence the split into a
--     tenant-wide branch (candidate property_id IS NULL, compare tenant_id only) and a per-property branch
--     (compare (tenant_id, property_id)); the block-scoped helper splits the same way over block_id.
--     This shape holds for the 20261208 bodies and for the PRM1 bodies (20261209090100). Any future
--     helper body must keep it. Nothing in the database enforces that: the helpers carry a COMMENT
--     saying so (end of this section) and the RLS-PERF equivalence tests catch a broken shape once they
--     are merged into supabase/tests/rls_tests.sql. Two ways to break it: a condition on another table
--     (e.g. "the property exists") makes H(T, NULL) false, so tenant-wide holders lose rows; treating a
--     NULL _property_id as a wildcard makes H(T, NULL) true for a property-scoped holder, so the
--     tenant-wide branch would grant every property of the tenant.
--   * NULL key columns: the old helpers answer false; `NULL IN (...)` is NULL, which RLS also treats as
--     "not visible" / "check failed".

-- has_tenant_role(caller, tenant_id, _role)
CREATE OR REPLACE FUNCTION private.rls_my_tenant_ids(_role public.app_role)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 4
AS $$
  SELECT DISTINCT ra.tenant_id
    FROM public.role_assignments ra
   WHERE ra.user_id = auth.uid()
     AND private.has_tenant_role(ra.user_id, ra.tenant_id, _role)
$$;

-- Property-scoped staff helpers H(caller, tenant_id, property_id). property_id NULL = tenant-wide.
CREATE OR REPLACE FUNCTION private.rls_my_property_scopes(_helper text)
RETURNS TABLE (tenant_id uuid, property_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 4
AS $$
  SELECT DISTINCT ra.tenant_id, ra.property_id
    FROM public.role_assignments ra
   WHERE ra.user_id = auth.uid()
     AND CASE _helper
           WHEN 'can_view_students'    THEN private.can_view_students(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_view_allocations' THEN private.can_view_allocations(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_view_complaints'  THEN private.can_view_complaints(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_view_gate_passes' THEN private.can_view_gate_passes(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_view_invoices'    THEN private.can_view_invoices(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_view_payments'    THEN private.can_view_payments(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'is_hostel_admin'      THEN private.is_hostel_admin(ra.user_id, ra.tenant_id, ra.property_id)
           WHEN 'can_manage_gate_events'
                                       THEN private.can_manage_gate_events(ra.user_id, ra.tenant_id, ra.property_id)
           -- reads auth.uid() itself (20261208092200 / PRM1)
           WHEN 'fn_accountant_reads_student_rows'
                                       THEN public.fn_accountant_reads_student_rows(ra.tenant_id, ra.property_id)
           ELSE false
         END
$$;

-- Block-scoped staff helpers H(caller, tenant_id, property_id, block_id). NULL = wildcard.
CREATE OR REPLACE FUNCTION private.rls_my_block_scopes(_helper text)
RETURNS TABLE (tenant_id uuid, property_id uuid, block_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 4
AS $$
  SELECT DISTINCT ra.tenant_id, ra.property_id, ra.block_id
    FROM public.role_assignments ra
   WHERE ra.user_id = auth.uid()
     AND CASE _helper
           WHEN 'can_view_attendance' THEN private.can_view_attendance(ra.user_id, ra.tenant_id, ra.property_id, ra.block_id)
           ELSE false
         END
$$;

-- Student self helpers H(caller, student_id): every one starts with is_owning_student.
CREATE OR REPLACE FUNCTION private.rls_my_student_ids(_helper text)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 1
AS $$
  SELECT s.id
    FROM public.students s
   WHERE s.profile_id = auth.uid()
     AND CASE _helper
           WHEN 'can_student_view_profile'     THEN private.can_student_view_profile(s.profile_id, s.id)
           WHEN 'can_student_view_attendance'  THEN private.can_student_view_attendance(s.profile_id, s.id)
           WHEN 'can_student_view_finance'     THEN private.can_student_view_finance(s.profile_id, s.id)
           WHEN 'can_student_view_complaints'  THEN private.can_student_view_complaints(s.profile_id, s.id)
           WHEN 'can_student_view_gate_passes' THEN private.can_student_view_gate_passes(s.profile_id, s.id)
           ELSE false
         END
$$;

-- Guardian helpers H(caller, student_id): every one requires a link to a guardian row of the caller.
--   'students_parent_read' = the "students parent read" policy body
--   (is_guardian_of_student AND can_guardian_view_child_profile).
--   'att_parent_read', 'complaints_parent_read', 'gate_parent_read' (gp_parent_read and ge_parent_read),
--   'allocations_parent_read' = the inline EXISTS of those policies, predicate for predicate. The
--   policies ran that EXISTS under the caller's own guardians / student_guardians RLS, this function
--   reads without it; the rows are the same because every row the EXISTS can match has
--   g.profile_id = caller, which guardians_select_scoped admits (`profile_id = auth.uid()`), and the
--   student_guardians row links to that guardian, which student_guardians_select_scoped admits
--   (`EXISTS (guardians g WHERE g.id = guardian_id AND g.profile_id = auth.uid())`, the nested guardians
--   row again visible through the same branch). Both are PERMISSIVE and neither table has a RESTRICTIVE
--   policy, so the nested RLS removed nothing from the EXISTS.
CREATE OR REPLACE FUNCTION private.rls_my_guardian_student_ids(_helper text)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 2
AS $$
  SELECT DISTINCT sg.student_id
    FROM public.guardians g
    JOIN public.student_guardians sg ON sg.guardian_id = g.id
   WHERE g.profile_id = auth.uid()
     AND CASE _helper
           WHEN 'is_viewing_parent' THEN private.is_viewing_parent(g.profile_id, sg.student_id)
           WHEN 'students_parent_read'
             THEN private.is_guardian_of_student(g.profile_id, sg.student_id)
              AND private.can_guardian_view_child_profile(g.profile_id, sg.student_id)
           WHEN 'att_parent_read'
             THEN sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
              AND g.portal_access_enabled IS TRUE AND sg.can_view_attendance = true
           WHEN 'complaints_parent_read'
             THEN sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
              AND g.portal_access_enabled IS TRUE AND sg.can_view_complaints = true
              AND g.deleted_at IS NULL
           WHEN 'gate_parent_read'
             THEN sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
              AND g.portal_access_enabled IS TRUE AND sg.can_view_gate_events = true
           WHEN 'allocations_parent_read'
             THEN sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
              AND g.portal_access_enabled IS TRUE
           ELSE false
         END
$$;

-- can_access_conversation(caller, conversation_id): it requires a conversation_participants row with
-- user_id = caller AND left_at IS NULL, so the caller's active participant rows are a complete candidate
-- set (cp_user_active_idx). (conversation_id, user_id) is unique.
CREATE OR REPLACE FUNCTION private.rls_my_conversation_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
ROWS 20
AS $$
  SELECT DISTINCT cp.conversation_id
    FROM public.conversation_participants cp
   WHERE cp.user_id = auth.uid()
     AND cp.left_at IS NULL
     AND private.can_access_conversation(cp.user_id, cp.conversation_id)
$$;

REVOKE ALL ON FUNCTION private.rls_my_tenant_ids(public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.rls_my_property_scopes(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.rls_my_block_scopes(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.rls_my_student_ids(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.rls_my_guardian_student_ids(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.rls_my_conversation_ids() FROM PUBLIC, anon;
-- Policies run as the querying role, which therefore needs EXECUTE (the rewritten policies are all
-- TO authenticated).
GRANT EXECUTE ON FUNCTION private.rls_my_tenant_ids(public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.rls_my_property_scopes(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.rls_my_block_scopes(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.rls_my_student_ids(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.rls_my_guardian_student_ids(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.rls_my_conversation_ids() TO authenticated, service_role;

-- The access equivalence above depends on the body shape of every helper the sets call (directly or
-- nested). Nothing enforces that shape, so each of those helpers says so in its COMMENT, where the next
-- person who edits it will see it. Appended to an existing comment; skipped when already present.
-- (public.fn_accountant_has_explicit_key, nested in fn_accountant_reads_student_rows, gets its comment
-- from 20261209090100, which replaces whatever is set here.)
DO $shape$
DECLARE
  v_marker constant text := 'RLS-PERF shape (20261208092900):';
  v_text   text;
  v_name   text;
  v_nsp    text;
  r        record;
  v_found  int;
BEGIN
  v_text := v_marker
    || ' private.rls_my_* (set-based RLS) enumerates the caller''s own candidate keys and asks this helper,'
    || ' so the policies on students, attendance, invoices, payments, complaints, gate_passes, allocations,'
    || ' gate_events, messages, conversations and conversation_participants stay equal to the per-row'
    || ' call only while this body keeps its shape: it may be true only through the caller''s own rows'
    || ' (_user_id, or auth.uid() for a helper without a user argument):'
    || ' (role_assignments ra with ra.user_id = _user_id AND ra.tenant_id = _tenant_id AND'
    || ' (ra.property_id IS NULL OR ra.property_id = _property_id) [AND (ra.block_id IS NULL OR'
    || ' ra.block_id = _block_id)] AND conditions on ra and constants only; or students.profile_id ='
    || ' _user_id; or a student_guardians link to guardians.profile_id = _user_id; or an active'
    || ' conversation_participants row of _user_id). No condition on other tables and no NULL-as-wildcard'
    || ' for _property_id / _block_id. Re-run the RLS-PERF equivalence tests after any change.';

  FOR v_nsp, v_name IN
    SELECT 'private', x FROM unnest(ARRAY[
      'has_tenant_role', 'is_hostel_admin',
      'has_operational_permission_property', 'has_operational_permission_scope',
      'has_role_permission', 'has_finance_permission',
      'can_view_students', 'can_view_allocations', 'can_view_complaints', 'can_view_gate_passes',
      'can_view_invoices', 'can_view_payments', 'can_view_attendance', 'can_manage_gate_events',
      'is_owning_student', 'can_student_view_profile', 'can_student_view_attendance',
      'can_student_view_finance', 'can_student_view_complaints', 'can_student_view_gate_passes',
      'is_viewing_parent', 'is_guardian_of_student', 'can_guardian_view_child_profile',
      'can_access_conversation']) AS x
    UNION ALL
    SELECT 'public', 'fn_accountant_reads_student_rows'
  LOOP
    v_found := 0;
    FOR r IN
      SELECT p.oid::pg_catalog.regprocedure AS sig, pg_catalog.obj_description(p.oid, 'pg_proc') AS cur
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = v_nsp AND p.proname = v_name
    LOOP
      v_found := v_found + 1;
      CONTINUE WHEN pg_catalog.strpos(coalesce(r.cur, ''), v_marker) > 0;
      EXECUTE pg_catalog.format('COMMENT ON FUNCTION %s IS %L', r.sig,
                                coalesce(r.cur || E'\n\n', '') || v_text);
    END LOOP;
    IF v_found = 0 THEN
      RAISE EXCEPTION 'rls_performance: %.% does not exist (deploy 20261208092700 first)', v_nsp, v_name;
    END IF;
  END LOOP;
END
$shape$;

-- -----------------------------------------------------------------------------
-- 3. Preconditions: the policies rewritten below must still be the definitions the rewrite was derived
--    from, and the storage helpers replaced below must still have their 20261208090800 / 091300 bodies.
--    Compared schema-less and whitespace-collapsed, with (SELECT auth.uid()) wrappers unwrapped, so the
--    check is the same before and after 20261208092700 and on a re-run.
-- -----------------------------------------------------------------------------
DO $pre$
DECLARE
  v_old_path text := pg_catalog.current_setting('search_path');
  r          record;
  v_oid      oid;
  v_cur      text;
  v_done     boolean;
  v_names    text;
BEGIN
  -- set_config(..., true) lasts until the end of the transaction: restored at the end of this block.
  PERFORM pg_catalog.set_config('search_path', '', true);

  SELECT string_agg(DISTINCT p.proname, '|') INTO v_names
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname IN ('public', 'private')
     AND p.pronargs = 1
     AND p.proargtypes[0] = 'pg_catalog.uuid'::pg_catalog.regtype
     AND p.proargnames[1] IN ('_user_id', 'p_user_id')
     AND NOT p.proretset
     AND p.provolatile IN ('s', 'i');
  v_names := coalesce(v_names, 'no_such_function_name');

  FOR r IN
    SELECT * FROM (VALUES
      ('public', 'students', 'students admin write', 'q', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'students', 'students admin write', 'w', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'students', 'students accountant granted read', 'q', $e$fn_accountant_reads_student_rows(tenant_id, property_id)$e$),
      ('public', 'students', 'students parent read', 'q', $e$(is_guardian_of_student(auth.uid(), id) AND can_guardian_view_child_profile(auth.uid(), id))$e$),
      ('public', 'students', 'students self read', 'q', $e$can_student_view_profile(auth.uid(), id)$e$),
      ('public', 'students', 'students warden read', 'q', $e$can_view_students(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'attendance', 'att_admin_all', 'q', $e$is_hostel_admin(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'attendance', 'att_admin_all', 'w', $e$is_hostel_admin(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'attendance', 'att_student_read', 'q', $e$can_student_view_attendance(auth.uid(), student_id)$e$),
      ('public', 'attendance', 'att_warden_select', 'q', $e$can_view_attendance(auth.uid(), tenant_id, property_id, block_id)$e$),
      ('public', 'invoices', 'invoices_parent_read', 'q', $e$is_viewing_parent(auth.uid(), student_id)$e$),
      ('public', 'invoices', 'invoices_staff_select', 'q', $e$can_view_invoices(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'invoices', 'invoices_student_read', 'q', $e$can_student_view_finance(auth.uid(), student_id)$e$),
      ('public', 'payments', 'payments_staff_select', 'q', $e$can_view_payments(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'payments', 'payments_student_read', 'q', $e$(can_student_view_finance(auth.uid(), student_id) OR is_viewing_parent(auth.uid(), student_id))$e$),
      ('public', 'complaints', 'complaints admin all', 'q', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'complaints', 'complaints admin all', 'w', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'complaints', 'complaints student self read', 'q', $e$can_student_view_complaints(auth.uid(), student_id)$e$),
      ('public', 'complaints', 'complaints warden read', 'q', $e$can_view_complaints(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'gate_passes', 'gp_admin_all', 'q', $e$is_hostel_admin(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'gate_passes', 'gp_admin_all', 'w', $e$is_hostel_admin(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'gate_passes', 'gp_student_own_read', 'q', $e$can_student_view_gate_passes(auth.uid(), student_id)$e$),
      ('public', 'gate_passes', 'gp_warden_select', 'q', $e$can_view_gate_passes(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'allocations', 'allocations accountant read', 'q', $e$has_tenant_role(auth.uid(), tenant_id, 'ACCOUNTANT'::app_role)$e$),
      ('public', 'allocations', 'allocations admin all', 'q', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'allocations', 'allocations admin all', 'w', $e$has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::app_role)$e$),
      ('public', 'allocations', 'allocations student read', 'q', $e$can_student_view_profile(auth.uid(), student_id)$e$),
      ('public', 'allocations', 'allocations warden read', 'q', $e$can_view_allocations(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'attendance', 'att_parent_read', 'q', $e$(EXISTS ( SELECT 1 FROM (student_guardians sg JOIN guardians g ON ((g.id = sg.guardian_id))) WHERE ((sg.student_id = attendance.student_id) AND (sg.unlinked_at IS NULL) AND (sg.portal_access_enabled IS TRUE) AND (g.portal_access_enabled IS TRUE) AND (g.profile_id = auth.uid()) AND (sg.can_view_attendance = true))))$e$),
      ('public', 'complaints', 'complaints parent read', 'q', $e$(EXISTS ( SELECT 1 FROM (student_guardians sg JOIN guardians g ON ((g.id = sg.guardian_id))) WHERE ((sg.student_id = complaints.student_id) AND (sg.unlinked_at IS NULL) AND (sg.portal_access_enabled IS TRUE) AND (g.portal_access_enabled IS TRUE) AND (sg.can_view_complaints = true) AND (g.profile_id = auth.uid()) AND (g.deleted_at IS NULL))))$e$),
      ('public', 'gate_passes', 'gp_parent_read', 'q', $e$(EXISTS ( SELECT 1 FROM (student_guardians sg JOIN guardians g ON ((g.id = sg.guardian_id))) WHERE ((sg.student_id = gate_passes.student_id) AND (sg.unlinked_at IS NULL) AND (sg.portal_access_enabled IS TRUE) AND (g.portal_access_enabled IS TRUE) AND (g.profile_id = auth.uid()) AND (sg.can_view_gate_events = true))))$e$),
      ('public', 'allocations', 'allocations parent read', 'q', $e$(EXISTS ( SELECT 1 FROM (student_guardians sg JOIN guardians g ON ((g.id = sg.guardian_id))) WHERE ((sg.student_id = allocations.student_id) AND (sg.unlinked_at IS NULL) AND (sg.portal_access_enabled IS TRUE) AND (g.portal_access_enabled IS TRUE) AND (g.profile_id = auth.uid()))))$e$),
      ('public', 'gate_events', 'ge_admin_read', 'q', $e$is_hostel_admin(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'gate_events', 'ge_warden_read', 'q', $e$can_manage_gate_events(auth.uid(), tenant_id, property_id)$e$),
      ('public', 'gate_events', 'ge_student_read', 'q', $e$((student_id IS NOT NULL) AND can_student_view_gate_passes(auth.uid(), student_id))$e$),
      ('public', 'gate_events', 'ge_parent_read', 'q', $e$((student_id IS NOT NULL) AND (EXISTS ( SELECT 1 FROM (student_guardians sg JOIN guardians g ON ((g.id = sg.guardian_id))) WHERE ((sg.student_id = gate_events.student_id) AND (sg.unlinked_at IS NULL) AND (sg.portal_access_enabled IS TRUE) AND (g.portal_access_enabled IS TRUE) AND (g.profile_id = auth.uid()) AND (sg.can_view_gate_events = true)))))$e$),
      ('public', 'messages', 'messages_select', 'q', $e$can_access_conversation(auth.uid(), conversation_id)$e$),
      ('public', 'conversation_participants', 'cp_select', 'q', $e$can_access_conversation(auth.uid(), conversation_id)$e$),
      ('public', 'conversations', 'conversations_select', 'q', $e$can_access_conversation(auth.uid(), id)$e$),
      ('storage', 'objects', 'complaint-media student read own', 'q', $e$((bucket_id = 'complaint-media'::text) AND (EXISTS ( SELECT 1 FROM complaints c WHERE (((c.id)::text = (storage.foldername(objects.name))[3]) AND ((c.tenant_id)::text = (storage.foldername(objects.name))[1]) AND ((c.property_id)::text = (storage.foldername(objects.name))[2]) AND (c.deleted_at IS NULL) AND can_student_view_complaints(auth.uid(), c.student_id)))))$e$),
      ('storage', 'objects', 'complaint-media student insert own', 'w', $e$((bucket_id = 'complaint-media'::text) AND (EXISTS ( SELECT 1 FROM complaints c WHERE (((c.id)::text = (storage.foldername(objects.name))[3]) AND ((c.tenant_id)::text = (storage.foldername(objects.name))[1]) AND ((c.property_id)::text = (storage.foldername(objects.name))[2]) AND (c.deleted_at IS NULL) AND can_student_edit_complaints(auth.uid(), c.student_id)))))$e$),
      ('storage', 'objects', 'receipts_student_parent_select', 'q', $e$((bucket_id = 'receipts'::text) AND (EXISTS ( SELECT 1 FROM (payments p JOIN students s ON ((s.id = p.student_id))) WHERE (((p.id)::text = split_part((storage.foldername(objects.name))[3], '.'::text, 1)) AND ((s.profile_id = auth.uid()) OR is_paying_parent(auth.uid(), s.id))))))$e$)
    ) AS t(nsp, tbl, pol, part, expected)
  LOOP
    SELECT p.oid,
           CASE r.part WHEN 'q' THEN pg_catalog.pg_get_expr(p.polqual, p.polrelid)
                       ELSE pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) END
      INTO v_oid, v_cur
      FROM pg_catalog.pg_policy p
      JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = r.nsp AND c.relname = r.tbl AND p.polname = r.pol;
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'rls_performance: policy "%" on %.% does not exist', r.pol, r.nsp, r.tbl;
    END IF;
    -- The set helpers are granted to authenticated only: every rewritten policy must be TO authenticated.
    IF (SELECT p.polroles FROM pg_catalog.pg_policy p WHERE p.oid = v_oid)
       IS DISTINCT FROM ARRAY[(SELECT a.oid FROM pg_catalog.pg_roles a WHERE a.rolname = 'authenticated')] THEN
      RAISE EXCEPTION 'rls_performance: policy "%" on %.% is not TO authenticated only', r.pol, r.nsp, r.tbl;
    END IF;

    -- Already rewritten by an earlier run of this migration.
    SELECT EXISTS (
             SELECT 1
               FROM pg_catalog.pg_depend d
               JOIN pg_catalog.pg_proc f ON f.oid = d.refobjid
              WHERE d.classid = 'pg_catalog.pg_policy'::pg_catalog.regclass
                AND d.objid = v_oid
                AND d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
                AND f.proname IN ('rls_my_tenant_ids', 'rls_my_property_scopes', 'rls_my_block_scopes',
                                  'rls_my_student_ids', 'rls_my_guardian_student_ids',
                                  'rls_my_conversation_ids', 'try_uuid'))
      INTO v_done;
    CONTINUE WHEN v_done;

    v_cur := pg_catalog.regexp_replace(v_cur, '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', 'auth.\1()', 'g');
    v_cur := pg_catalog.regexp_replace(v_cur,
               '\( SELECT ((?:public|private)\.(' || v_names || '))\(auth\.uid\(\)\) AS \2\)', '\1(auth.uid())', 'g');
    v_cur := pg_catalog.replace(pg_catalog.replace(v_cur, 'public.', ''), 'private.', '');
    v_cur := pg_catalog.btrim(pg_catalog.regexp_replace(v_cur, '\s+', ' ', 'g'));
    IF v_cur IS DISTINCT FROM r.expected THEN
      RAISE EXCEPTION 'rls_performance: policy "%" on %.% (%) changed since this rewrite was derived: %',
        r.pol, r.nsp, r.tbl, r.part, v_cur;
    END IF;
  END LOOP;

  -- Storage helpers replaced in section 5: still the bodies this migration was written against
  -- (schema-less, whitespace-collapsed md5), or already rewritten by an earlier run.
  FOR r IN
    SELECT * FROM (VALUES
      ('can_delete_own_recent_complaint_media(uuid,text)', 'ef8f55e0a8914ee985d0e45e735010a5'),
      ('can_guardian_attach_complaint_media(uuid,text)', '686435f55c8226ee6c0080b6ce5f9269'),
      ('can_guardian_view_complaint_media(uuid,text)', '985fbf10b07dc1a2bd2c1b65568364a4')
    ) AS t(sig, body_md5)
  LOOP
    v_oid := pg_catalog.to_regprocedure('private.' || r.sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'rls_performance: private.% does not exist (deploy 20261208092700 first)', r.sig;
    END IF;
    SELECT pg_catalog.btrim(pg_catalog.regexp_replace(
             pg_catalog.replace(pg_catalog.replace(p.prosrc, 'public.', ''), 'private.', ''), '\s+', ' ', 'g'))
      INTO v_cur
      FROM pg_catalog.pg_proc p
     WHERE p.oid = v_oid;
    IF pg_catalog.md5(v_cur) <> r.body_md5 AND v_cur !~ 'try_uuid\(' THEN
      RAISE EXCEPTION 'rls_performance: private.% changed since this migration was written', r.sig;
    END IF;
  END LOOP;

  PERFORM pg_catalog.set_config('search_path', v_old_path, true);
END
$pre$;

-- -----------------------------------------------------------------------------
-- 4. Hot-table SELECT branches -> set membership (finding 3) and the duplicate admin policy (finding 37)
-- -----------------------------------------------------------------------------
-- Not rewritten here (left to the mechanical pass in section 6): the write policies (one row per
-- statement), conversations_admin_manage / cp_admin_manage, and the per-row helpers of documents
-- ("documents parent read", complaint documents, receipts, support tickets), leave_requests, visitors,
-- refunds, deposit_ledger_entries and complaint_comments (not hot paths in the audit).
-- The parent branches that were inline EXISTS over student_guardians / guardians (att_parent_read,
-- "complaints parent read", gp_parent_read, ge_parent_read, "allocations parent read") ARE rewritten:
-- see rls_my_guardian_student_ids for why the nested guardians / student_guardians RLS did not remove
-- any row from those EXISTS, so the definer set has exactly the same students. Besides the per-row
-- work, this keeps the nested guardians / student_guardians policy trees (fn_warden_guardian_access,
-- fn_accountant_reads_guardian, ...) out of the plan of every query on these tables, for every role.

-- students -------------------------------------------------------------------
-- "students admin write" is FOR ALL TO authenticated with the same USING as "students admin read"
-- (SELECT TO authenticated): the SELECT rows are already granted, so the read policy is redundant.
DO $dup$
DECLARE
  v_read  text;
  v_write text;
  v_ok    boolean;
BEGIN
  SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid) INTO v_read
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = 'public.students'::regclass AND p.polname = 'students admin read';
  IF v_read IS NULL THEN
    RETURN;  -- already dropped
  END IF;
  SELECT pg_catalog.pg_get_expr(w.polqual, w.polrelid),
         w.polcmd = '*' AND w.polpermissive AND r.polpermissive AND r.polcmd = 'r'
           AND w.polroles @> r.polroles
    INTO v_write, v_ok
    FROM pg_catalog.pg_policy w
    JOIN pg_catalog.pg_policy r ON r.polrelid = w.polrelid AND r.polname = 'students admin read'
   WHERE w.polrelid = 'public.students'::regclass AND w.polname = 'students admin write';
  IF v_ok IS NOT TRUE OR v_write IS DISTINCT FROM v_read THEN
    RAISE EXCEPTION 'rls_performance: "students admin read" is not covered by "students admin write"';
  END IF;
  DROP POLICY "students admin read" ON public.students;
END
$dup$;

ALTER POLICY "students admin write" ON public.students
  USING (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)))
  WITH CHECK (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)));

ALTER POLICY "students accountant granted read" ON public.students
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('fn_accountant_reads_student_rows') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('fn_accountant_reads_student_rows') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY "students parent read" ON public.students
  USING (id IN (SELECT private.rls_my_guardian_student_ids('students_parent_read')));

ALTER POLICY "students self read" ON public.students
  USING (id IN (SELECT private.rls_my_student_ids('can_student_view_profile')));

ALTER POLICY "students warden read" ON public.students
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_students') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_students') s
                                     WHERE s.property_id IS NOT NULL)
  );

-- attendance -----------------------------------------------------------------
ALTER POLICY att_admin_all ON public.attendance
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('is_hostel_admin') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('is_hostel_admin') s
                                     WHERE s.property_id IS NOT NULL)
  )
  WITH CHECK (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('is_hostel_admin') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('is_hostel_admin') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY att_student_read ON public.attendance
  USING (student_id IN (SELECT private.rls_my_student_ids('can_student_view_attendance')));

-- can_view_attendance = has_operational_permission_scope: property and block are both wildcards.
ALTER POLICY att_warden_select ON public.attendance
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_block_scopes('can_view_attendance') s
                   WHERE s.property_id IS NULL AND s.block_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_block_scopes('can_view_attendance') s
                                     WHERE s.property_id IS NOT NULL AND s.block_id IS NULL)
    OR (tenant_id, block_id) IN (SELECT s.tenant_id, s.block_id
                                   FROM private.rls_my_block_scopes('can_view_attendance') s
                                  WHERE s.property_id IS NULL AND s.block_id IS NOT NULL)
    OR (tenant_id, property_id, block_id) IN (SELECT s.tenant_id, s.property_id, s.block_id
                                                FROM private.rls_my_block_scopes('can_view_attendance') s
                                               WHERE s.property_id IS NOT NULL AND s.block_id IS NOT NULL)
  );

-- invoices -------------------------------------------------------------------
ALTER POLICY invoices_parent_read ON public.invoices
  USING (student_id IN (SELECT private.rls_my_guardian_student_ids('is_viewing_parent')));

ALTER POLICY invoices_staff_select ON public.invoices
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_invoices') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_invoices') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY invoices_student_read ON public.invoices
  USING (student_id IN (SELECT private.rls_my_student_ids('can_student_view_finance')));

-- payments -------------------------------------------------------------------
ALTER POLICY payments_staff_select ON public.payments
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_payments') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_payments') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY payments_student_read ON public.payments
  USING (
    student_id IN (SELECT private.rls_my_student_ids('can_student_view_finance'))
    OR student_id IN (SELECT private.rls_my_guardian_student_ids('is_viewing_parent'))
  );

-- attendance parent branch (same predicate as the inline EXISTS; see rls_my_guardian_student_ids)
ALTER POLICY att_parent_read ON public.attendance
  USING (student_id IN (SELECT private.rls_my_guardian_student_ids('att_parent_read')));

-- complaints -----------------------------------------------------------------
ALTER POLICY "complaints admin all" ON public.complaints
  USING (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)))
  WITH CHECK (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)));

ALTER POLICY "complaints parent read" ON public.complaints
  USING (student_id IN (SELECT private.rls_my_guardian_student_ids('complaints_parent_read')));

ALTER POLICY "complaints student self read" ON public.complaints
  USING (student_id IN (SELECT private.rls_my_student_ids('can_student_view_complaints')));

ALTER POLICY "complaints warden read" ON public.complaints
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_complaints') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_complaints') s
                                     WHERE s.property_id IS NOT NULL)
  );

-- gate_passes ----------------------------------------------------------------
ALTER POLICY gp_admin_all ON public.gate_passes
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('is_hostel_admin') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('is_hostel_admin') s
                                     WHERE s.property_id IS NOT NULL)
  )
  WITH CHECK (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('is_hostel_admin') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('is_hostel_admin') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY gp_parent_read ON public.gate_passes
  USING (student_id IN (SELECT private.rls_my_guardian_student_ids('gate_parent_read')));

ALTER POLICY gp_student_own_read ON public.gate_passes
  USING (student_id IN (SELECT private.rls_my_student_ids('can_student_view_gate_passes')));

ALTER POLICY gp_warden_select ON public.gate_passes
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_gate_passes') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_gate_passes') s
                                     WHERE s.property_id IS NOT NULL)
  );

-- allocations ----------------------------------------------------------------
ALTER POLICY "allocations accountant read" ON public.allocations
  USING (tenant_id IN (SELECT private.rls_my_tenant_ids('ACCOUNTANT'::public.app_role)));

ALTER POLICY "allocations admin all" ON public.allocations
  USING (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)))
  WITH CHECK (tenant_id IN (SELECT private.rls_my_tenant_ids('HOSTEL_ADMIN'::public.app_role)));

ALTER POLICY "allocations parent read" ON public.allocations
  USING (student_id IN (SELECT private.rls_my_guardian_student_ids('allocations_parent_read')));

ALTER POLICY "allocations student read" ON public.allocations
  USING (student_id IN (SELECT private.rls_my_student_ids('can_student_view_profile')));

ALTER POLICY "allocations warden read" ON public.allocations
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_view_allocations') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_view_allocations') s
                                     WHERE s.property_id IS NOT NULL)
  );

-- gate_events (realtime; attendance-day view reads a whole property-day) -------
ALTER POLICY ge_admin_read ON public.gate_events
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('is_hostel_admin') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('is_hostel_admin') s
                                     WHERE s.property_id IS NOT NULL)
  );

-- can_manage_gate_events = has_operational_permission_property(..., 'gate_events')
ALTER POLICY ge_warden_read ON public.gate_events
  USING (
    tenant_id IN (SELECT s.tenant_id FROM private.rls_my_property_scopes('can_manage_gate_events') s
                   WHERE s.property_id IS NULL)
    OR (tenant_id, property_id) IN (SELECT s.tenant_id, s.property_id
                                      FROM private.rls_my_property_scopes('can_manage_gate_events') s
                                     WHERE s.property_id IS NOT NULL)
  );

ALTER POLICY ge_student_read ON public.gate_events
  USING (student_id IS NOT NULL
         AND student_id IN (SELECT private.rls_my_student_ids('can_student_view_gate_passes')));

ALTER POLICY ge_parent_read ON public.gate_events
  USING (student_id IS NOT NULL
         AND student_id IN (SELECT private.rls_my_guardian_student_ids('gate_parent_read')));

-- messages / conversations / conversation_participants (realtime; inbox RPC fn_my_conversations reads
-- every message row of the caller's conversations) ------------------------------
ALTER POLICY messages_select ON public.messages
  USING (conversation_id IN (SELECT private.rls_my_conversation_ids()));

ALTER POLICY cp_select ON public.conversation_participants
  USING (conversation_id IN (SELECT private.rls_my_conversation_ids()));

ALTER POLICY conversations_select ON public.conversations
  USING (id IN (SELECT private.rls_my_conversation_ids()));

-- -----------------------------------------------------------------------------
-- 5. Storage: typed primary-key match in front of the text match (finding 13)
-- -----------------------------------------------------------------------------
-- c.id::text = seg  <=>  c.id = public.try_uuid(seg) AND c.id::text = seg
--   (uuid::text is the lowercase canonical form, which try_uuid always parses back to the same uuid;
--   try_uuid is IMMUTABLE and returns NULL instead of raising on a malformed segment). The first
--   conjunct is an index condition on the primary key; the second keeps the exact accepted spelling.
-- Bodies otherwise identical to 20261208090800 / 20261208091300 after 20261208092700 (nested helpers
-- called as private.<fn>). CREATE OR REPLACE keeps the OID (policies), owner and grants.

CREATE OR REPLACE FUNCTION private.can_delete_own_recent_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = private, public, pg_temp
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.complaints c
        WHERE c.id = public.try_uuid((storage.foldername(_object_name))[3])
          AND c.id::text = (storage.foldername(_object_name))[3]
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

CREATE OR REPLACE FUNCTION private.can_guardian_attach_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = private, public, pg_temp
AS $$
  SELECT _user_id IS NOT NULL
     -- Exactly {tenant}/{property}/{complaint}/{file}: no deeper folders for parent uploads.
     AND coalesce(array_length(storage.foldername(_object_name), 1), 0) = 3
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
        WHERE c.id = public.try_uuid((storage.foldername(_object_name))[3])
          AND c.id::text = (storage.foldername(_object_name))[3]
          AND c.tenant_id::text = (storage.foldername(_object_name))[1]
          AND c.property_id::text = (storage.foldername(_object_name))[2]
          AND private.can_guardian_attach_complaint_document(_user_id, c.id, c.tenant_id, c.property_id)
     );
$$;

CREATE OR REPLACE FUNCTION private.can_guardian_view_complaint_media(_user_id uuid, _object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = private, public, pg_temp
AS $$
  SELECT _user_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.complaints c
        WHERE c.id = public.try_uuid((storage.foldername(_object_name))[3])
          AND c.id::text = (storage.foldername(_object_name))[3]
          AND c.tenant_id::text = (storage.foldername(_object_name))[1]
          AND c.property_id::text = (storage.foldername(_object_name))[2]
          AND private.can_guardian_view_complaint_document(_user_id, c.id, c.tenant_id)
     );
$$;

-- Same grants as after 20261208090800 / 091300 / 092700 (restated; CREATE OR REPLACE kept them).
REVOKE ALL ON FUNCTION private.can_delete_own_recent_complaint_media(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_guardian_attach_complaint_media(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_guardian_view_complaint_media(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_delete_own_recent_complaint_media(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_guardian_attach_complaint_media(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_guardian_view_complaint_media(uuid, text) TO authenticated, service_role;

-- Live storage policies (20261205100000 / 20260717112956): same predicates plus the typed match.
ALTER POLICY "complaint-media student read own" ON storage.objects
  USING (
    bucket_id = 'complaint-media'
    AND EXISTS (
      SELECT 1
        FROM public.complaints c
       WHERE c.id = public.try_uuid((storage.foldername(objects.name))[3])
         AND c.id::text = (storage.foldername(objects.name))[3]
         AND c.tenant_id::text = (storage.foldername(objects.name))[1]
         AND c.property_id::text = (storage.foldername(objects.name))[2]
         AND c.deleted_at IS NULL
         AND private.can_student_view_complaints((SELECT auth.uid()), c.student_id)
    )
  );

ALTER POLICY "complaint-media student insert own" ON storage.objects
  WITH CHECK (
    bucket_id = 'complaint-media'
    AND EXISTS (
      SELECT 1
        FROM public.complaints c
       WHERE c.id = public.try_uuid((storage.foldername(objects.name))[3])
         AND c.id::text = (storage.foldername(objects.name))[3]
         AND c.tenant_id::text = (storage.foldername(objects.name))[1]
         AND c.property_id::text = (storage.foldername(objects.name))[2]
         AND c.deleted_at IS NULL
         AND private.can_student_edit_complaints((SELECT auth.uid()), c.student_id)
    )
  );

ALTER POLICY receipts_student_parent_select ON storage.objects
  USING (
    bucket_id = 'receipts'
    AND EXISTS (
      SELECT 1
        FROM public.payments p
        JOIN public.students s ON s.id = p.student_id
       WHERE p.id = public.try_uuid(split_part((storage.foldername(objects.name))[3], '.', 1))
         AND p.id::text = split_part((storage.foldername(objects.name))[3], '.', 1)
         AND (s.profile_id = (SELECT auth.uid()) OR private.is_paying_parent((SELECT auth.uid()), s.id))
    )
  );

-- The rewritten policies must call implementations, never the caller-only public wrappers of
-- 20261208092700 (same answer for auth.uid(), but one more non-inlinable call per row).
DO $nowrap$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(DISTINCT c.relname || '.' || p.polname || ' -> public.' || f.proname, ', ')
    INTO v_bad
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_depend d ON d.classid = 'pg_catalog.pg_policy'::pg_catalog.regclass AND d.objid = p.oid
                               AND d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
    JOIN pg_catalog.pg_proc f ON f.oid = d.refobjid
   WHERE f.pronamespace = 'public'::regnamespace
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_proc q
                  WHERE q.pronamespace = 'private'::regnamespace
                    AND q.proname = f.proname AND q.proargtypes = f.proargtypes)
     AND (c.relnamespace, c.relname) IN (('public'::regnamespace, 'students'), ('public'::regnamespace, 'attendance'),
                                        ('public'::regnamespace, 'invoices'), ('public'::regnamespace, 'payments'),
                                        ('public'::regnamespace, 'complaints'), ('public'::regnamespace, 'gate_passes'),
                                        ('public'::regnamespace, 'allocations'), ('public'::regnamespace, 'gate_events'),
                                        ('public'::regnamespace, 'messages'), ('public'::regnamespace, 'conversations'),
                                        ('public'::regnamespace, 'conversation_participants'),
                                        ('storage'::regnamespace, 'objects'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'rls_performance: policies call public wrappers instead of private helpers: %', v_bad;
  END IF;
END
$nowrap$;

-- -----------------------------------------------------------------------------
-- 6. Mechanical initPlan rewrite of every policy in public and storage (findings 14 and 9)
-- -----------------------------------------------------------------------------
-- Under search_path = '' pg_get_expr prints every name schema-qualified (as pg_dump does), so the
-- re-applied text binds to exactly the same objects. N() below removes existing wrappers, W() adds them
-- everywhere, in the form pg_get_expr prints them (a sub-SELECT target is always printed with
-- `AS <column name>`, i.e. `( SELECT private.f(( SELECT auth.uid() AS uid)) AS f)`), so a policy is
-- altered only when W(N(text)) differs from its text and a re-run alters nothing. Per altered policy:
--   * pg_depend objects referenced (functions, tables, types, columns) are the same set as before;
--   * the number of auth.uid() / auth.jwt() / auth.role() call nodes is the same as before, and equals
--     the number of textual occurrences (so no string literal was touched);
--   * N(new text) = N(old text), i.e. the expressions differ only by the (SELECT ...) wrappers;
--   * no unwrapped auth.uid() / auth.jwt() / auth.role() call is left.
-- Wrapped helpers: SECURITY DEFINER/INVOKER functions in public or private whose ONLY argument is the
-- caller's user id (first argument named _user_id / p_user_id, not volatile, not set-returning), and
-- only where that argument is literally (SELECT auth.uid()). Helpers that take row columns are left
-- as they are (row-dependent; see section 4). Only USING is given for policies without WITH CHECK and
-- vice versa, so the command / role / permissive settings are untouched.
DO $initplan$
DECLARE
  v_old_path  text := pg_catalog.current_setting('search_path');
  v_names     text;
  v_fn        oid[];
  v_fn_name   text[] := ARRAY['uid', 'jwt', 'role'];
  r           record;
  v_q         text;
  v_w         text;
  v_nq        text;
  v_nw        text;
  v_new_q     text;
  v_new_w     text;
  v_after_q   text;
  v_after_w   text;
  v_deps      text[];
  v_deps_new  text[];
  v_nodes     int[];
  v_nodes_new int[];
  v_text      int;
  v_nodes_txt text;
  v_total     bigint;
  v_total_new bigint;
  v_altered   int := 0;
  i           int;
BEGIN
  v_fn := ARRAY[pg_catalog.to_regprocedure('auth.uid()')::oid,
                pg_catalog.to_regprocedure('auth.jwt()')::oid,
                pg_catalog.to_regprocedure('auth.role()')::oid];

  PERFORM pg_catalog.set_config('search_path', '', true);

  SELECT string_agg(DISTINCT p.proname, '|') INTO v_names
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace s ON s.oid = p.pronamespace
   WHERE s.nspname IN ('public', 'private')
     AND p.pronargs = 1
     AND p.proargtypes[0] = 'pg_catalog.uuid'::pg_catalog.regtype
     AND p.proargnames[1] IN ('_user_id', 'p_user_id')
     AND NOT p.proretset
     AND p.provolatile IN ('s', 'i')
     AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc o
                      WHERE o.pronamespace = p.pronamespace AND o.proname = p.proname
                        AND o.provolatile = 'v');
  v_names := coalesce(v_names, 'no_such_function_name');

  SELECT count(*) INTO v_total
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'storage');

  FOR r IN
    SELECT p.oid, n.nspname, c.relname, p.polname, p.polrelid,
           pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS q,
           pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) AS w,
           coalesce(p.polqual::text, '') || ' ' || coalesce(p.polwithcheck::text, '') AS nodes
      FROM pg_catalog.pg_policy p
      JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'storage')
     ORDER BY n.nspname, c.relname, p.polname
  LOOP
    -- N(): unwrap
    v_nq := pg_catalog.regexp_replace(r.q, '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', 'auth.\1()', 'g');
    v_nq := pg_catalog.regexp_replace(v_nq,
              '\( SELECT ((?:public|private)\.(' || v_names || '))\(auth\.uid\(\)\) AS \2\)', '\1(auth.uid())', 'g');
    v_nw := pg_catalog.regexp_replace(r.w, '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', 'auth.\1()', 'g');
    v_nw := pg_catalog.regexp_replace(v_nw,
              '\( SELECT ((?:public|private)\.(' || v_names || '))\(auth\.uid\(\)\) AS \2\)', '\1(auth.uid())', 'g');
    -- W(): wrap
    v_new_q := pg_catalog.regexp_replace(v_nq, '\mauth\.(uid|jwt|role)\(\)', '( SELECT auth.\1() AS \1)', 'g');
    v_new_q := pg_catalog.regexp_replace(v_new_q,
                 '\m((?:public|private)\.(' || v_names || '))\(\( SELECT auth\.uid\(\) AS uid\)\)',
                 '( SELECT \1(( SELECT auth.uid() AS uid)) AS \2)', 'g');
    v_new_w := pg_catalog.regexp_replace(v_nw, '\mauth\.(uid|jwt|role)\(\)', '( SELECT auth.\1() AS \1)', 'g');
    v_new_w := pg_catalog.regexp_replace(v_new_w,
                 '\m((?:public|private)\.(' || v_names || '))\(\( SELECT auth\.uid\(\) AS uid\)\)',
                 '( SELECT \1(( SELECT auth.uid() AS uid)) AS \2)', 'g');

    CONTINUE WHEN v_new_q IS NOT DISTINCT FROM r.q AND v_new_w IS NOT DISTINCT FROM r.w;

    -- auth.* call nodes in the stored expression = textual calls (nothing inside a string literal).
    v_nodes := ARRAY[]::int[];
    FOR i IN 1..3 LOOP
      v_nodes := v_nodes || coalesce(pg_catalog.regexp_count(r.nodes, ':funcid ' || v_fn[i] || ' '), 0);
      v_text := coalesce(pg_catalog.regexp_count(v_nq, '\mauth\.' || v_fn_name[i] || '\(\)'), 0)
              + coalesce(pg_catalog.regexp_count(v_nw, '\mauth\.' || v_fn_name[i] || '\(\)'), 0);
      IF v_fn[i] IS NOT NULL AND v_text <> v_nodes[i] THEN
        RAISE EXCEPTION 'rls_performance: %.% "%": % auth.%() call nodes but % in the text',
          r.nspname, r.relname, r.polname, v_nodes[i], v_fn_name[i], v_text;
      END IF;
    END LOOP;

    SELECT array_agg(DISTINCT d.refclassid::text || ':' || d.refobjid::text || ':' || d.refobjsubid::text
                     ORDER BY d.refclassid::text || ':' || d.refobjid::text || ':' || d.refobjsubid::text)
      INTO v_deps
      FROM pg_catalog.pg_depend d
     WHERE d.classid = 'pg_catalog.pg_policy'::pg_catalog.regclass AND d.objid = r.oid;

    EXECUTE pg_catalog.format('ALTER POLICY %I ON %I.%I', r.polname, r.nspname, r.relname)
         || CASE WHEN r.q IS NOT NULL THEN ' USING (' || v_new_q || ')' ELSE '' END
         || CASE WHEN r.w IS NOT NULL THEN ' WITH CHECK (' || v_new_w || ')' ELSE '' END;
    v_altered := v_altered + 1;

    SELECT array_agg(DISTINCT d.refclassid::text || ':' || d.refobjid::text || ':' || d.refobjsubid::text
                     ORDER BY d.refclassid::text || ':' || d.refobjid::text || ':' || d.refobjsubid::text)
      INTO v_deps_new
      FROM pg_catalog.pg_depend d
     WHERE d.classid = 'pg_catalog.pg_policy'::pg_catalog.regclass AND d.objid = r.oid;
    IF v_deps_new IS DISTINCT FROM v_deps THEN
      RAISE EXCEPTION 'rls_performance: %.% "%": referenced objects changed (% -> %)',
        r.nspname, r.relname, r.polname, v_deps, v_deps_new;
    END IF;

    SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid),
           coalesce(p.polqual::text, '') || ' ' || coalesce(p.polwithcheck::text, '')
      INTO v_after_q, v_after_w, v_nodes_txt
      FROM pg_catalog.pg_policy p
     WHERE p.oid = r.oid;

    v_nodes_new := ARRAY[]::int[];
    FOR i IN 1..3 LOOP
      v_nodes_new := v_nodes_new || coalesce(pg_catalog.regexp_count(v_nodes_txt, ':funcid ' || v_fn[i] || ' '), 0);
    END LOOP;
    IF v_nodes_new IS DISTINCT FROM v_nodes THEN
      RAISE EXCEPTION 'rls_performance: %.% "%": auth.* call count changed (% -> %)',
        r.nspname, r.relname, r.polname, v_nodes, v_nodes_new;
    END IF;

    -- Only wrappers were added.
    v_after_q := pg_catalog.regexp_replace(v_after_q, '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', 'auth.\1()', 'g');
    v_after_q := pg_catalog.regexp_replace(v_after_q,
                   '\( SELECT ((?:public|private)\.(' || v_names || '))\(auth\.uid\(\)\) AS \2\)', '\1(auth.uid())', 'g');
    v_after_w := pg_catalog.regexp_replace(v_after_w, '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', 'auth.\1()', 'g');
    v_after_w := pg_catalog.regexp_replace(v_after_w,
                   '\( SELECT ((?:public|private)\.(' || v_names || '))\(auth\.uid\(\)\) AS \2\)', '\1(auth.uid())', 'g');
    IF v_after_q IS DISTINCT FROM v_nq OR v_after_w IS DISTINCT FROM v_nw THEN
      RAISE EXCEPTION 'rls_performance: %.% "%": expression changed beyond the wrappers: % / %',
        r.nspname, r.relname, r.polname, v_after_q, v_after_w;
    END IF;

    -- Nothing left unwrapped.
    SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
      INTO v_after_q, v_after_w
      FROM pg_catalog.pg_policy p
     WHERE p.oid = r.oid;
    IF pg_catalog.regexp_replace(coalesce(v_after_q, '') || ' ' || coalesce(v_after_w, ''),
                                 '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', '', 'g') ~ '\mauth\.(uid|jwt|role)\(\)' THEN
      RAISE EXCEPTION 'rls_performance: %.% "%": an auth.* call is still evaluated per row',
        r.nspname, r.relname, r.polname;
    END IF;
  END LOOP;

  SELECT count(*) INTO v_total_new
    FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'storage');
  IF v_total_new <> v_total THEN
    RAISE EXCEPTION 'rls_performance: policy count changed during the rewrite (% -> %)', v_total, v_total_new;
  END IF;

  PERFORM pg_catalog.set_config('search_path', v_old_path, true);
  RAISE NOTICE 'rls_performance: % policies rewritten for initPlan evaluation', v_altered;
END
$initplan$;

-- Finding 9 (the bell query): the KYC gate now runs once per statement.
DO $kyc$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policy p
     WHERE p.polrelid = 'public.notifications'::regclass
       AND p.polname = 'notifications recipient read'
       AND pg_catalog.pg_get_expr(p.polqual, p.polrelid)
             ~ '\( SELECT (private\.)?is_student_kyc_verified\(\( SELECT auth\.uid\(\) AS uid\)\)'
  ) THEN
    RAISE EXCEPTION 'rls_performance: "notifications recipient read" still calls is_student_kyc_verified per row';
  END IF;
END
$kyc$;
