-- =============================================================================
-- Hostylia RLS + RBAC assertion suite (Phase 12).
-- Runs as postgres in psql; each test SETs LOCAL role + JWT claims to
-- simulate each seeded user, runs SELECT/INSERT/UPDATE, and asserts row
-- counts or expected errors via DO blocks. Any failure raises EXCEPTION.
--
-- Prereqs:
--   \i supabase/seed.sql
--
-- Run:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/rls_tests.sql
--
-- Organized against PRD Sec 7's permission matrix (STUDENT, PARENT,
-- WARDEN, ACCOUNTANT, HOSTEL_ADMIN, SUPER_ADMIN). Every table in scope
-- has at least one positive (in-scope) + one negative (out-of-scope) test.
-- =============================================================================

\set ON_ERROR_STOP on

-- Reusable UUID handles (documented for readability).
--   tenant A = 11111111-1111-1111-1111-111111111111
--   tenant B = 22222222-2222-2222-2222-222222222222
--   admin_A  = 00000000-0000-0000-0000-000000000010
--   accountant_A = ..013 ; admin_A2 = ..014
--   warden_A_blockA = ..011 ; warden_A_blockB = ..012
--   student_01 profile = ..020 ; student_02 profile = ..021
--   parent_01 profile = ..040 (can approve + pay for student 01)
--   parent_02 profile = ..041 (view only for student 02)
--   student_B01 profile = ..101 ; parent_B01 = ..102
--   admin_B = ..100

-- ---------- helpers ------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.assume(_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role','authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assume_anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','anon',true);
  PERFORM set_config('request.jwt.claims', json_build_object('role','anon')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_eq(_actual bigint, _expected bigint, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected %, got %', _label, _expected, _actual;
  ELSE
    RAISE NOTICE 'OK  [%] = %', _label, _actual;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_ge(_actual bigint, _min bigint, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual < _min THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected >= %, got %', _label, _min, _actual;
  ELSE
    RAISE NOTICE 'OK  [%] = % (>=%)', _label, _actual, _min;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_throws(_sql text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'OK  [%] correctly rejected: %', _label, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected error, statement succeeded', _label;
END $$;

-- Rows touched by a write. A WITH holding UPDATE/INSERT/DELETE is only legal at
-- the top level of a statement (0A000 inside a sub-select), so writes whose row
-- count is asserted run through EXECUTE here instead.
CREATE OR REPLACE FUNCTION pg_temp.affected(_sql text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE _sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The statement must fail with this exact SQLSTATE (e.g. a generic 42501, not
-- an integrity error that would leak whether another tenant's row exists).
CREATE OR REPLACE FUNCTION pg_temp.assert_sqlstate(_sql text, _state text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = _state THEN
      RAISE NOTICE 'OK  [%] rejected with %', _label, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected SQLSTATE %, got % (%)', _label, _state, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected SQLSTATE %, statement succeeded', _label, _state;
END $$;

-- =============================================================================
-- SECTION 1 — Tenant isolation (every scoped table)
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B students');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B beds');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B complaints');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B gate_passes');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.attendance WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B attendance');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B notices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fee_plans WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B fee_plans');
-- Positive: AdminA sees own tenant
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 15, 'AdminA sees Tenant A students');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 5, 'AdminA sees Tenant A invoices');
ROLLBACK;

-- =============================================================================
-- SECTION 2 — Warden block scoping
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden Block A only
-- Should see students in Block A (5 in rooms r001-r003) + not moved-out student 08
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students WHERE property_id='11111111-1111-1111-1111-11111111a001'), 1, 'WardenA can see property A1 students');
-- Cannot write attendance for Block B students
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.attendance (tenant_id, property_id, block_id, student_id, attendance_date, status, marked_by)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b002','11111111-1111-1111-1111-111111110007', current_date - 1, 'PRESENT','00000000-0000-0000-0000-000000000011')$sql$,
  'WardenA_BlockA cannot insert attendance into Block B');
ROLLBACK;

-- =============================================================================
-- SECTION 3 — Parent scoping (own children only, permission flags respected)
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 → linked to Student 01
-- Sees own student's invoices only
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'Parent01 sees own child invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110004'), 0, 'Parent01 cannot see other student invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'Parent01 cannot see other tenant invoices');
-- Parent 02 has can_pay_fees=false → cannot see invoices (per is_paying_parent policy on invoices)
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110002'), 0, 'Parent02 without can_pay_fees cannot read invoices');
ROLLBACK;

-- =============================================================================
-- SECTION 4 — Student scoping (own row only)
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE profile_id='00000000-0000-0000-0000-000000000020'), 1, 'Student sees own student row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE profile_id='00000000-0000-0000-0000-000000000021'), 0, 'Student cannot see other student rows');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'Student sees own complaints');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110002'), 0, 'Student cannot see peer complaints');
ROLLBACK;

-- =============================================================================
-- SECTION 5 — Refund maker/checker (self-approval blocked)
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A initiated refund
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Trying self approve')$sql$,
  'Refund initiator cannot self-approve (via fn_approve_refund)');
-- Also: an accountant (non-HOSTEL_ADMIN) cannot approve at all
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN (not initiator)
-- Would succeed but we ROLLBACK to keep fixture intact
DO $$ BEGIN
  PERFORM public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Second-signer approval');
  RAISE NOTICE 'OK  [Refund maker-checker: HOSTEL_ADMIN can approve someone else''s refund]';
END $$;
ROLLBACK;

-- =============================================================================
-- SECTION 6 — SUPER_ADMIN sees platform tables
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- super
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.tenants), 2, 'SUPER sees both tenants');
-- Regular admin cannot escalate
ROLLBACK;

-- =============================================================================
-- SECTION 7 — Anon role has no access to authenticated tables
-- =============================================================================
BEGIN;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students), 0, 'anon cannot read students');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices), 0, 'anon cannot read invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes), 0, 'anon cannot read gate_passes');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications), 0, 'anon cannot read notifications');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.support_sessions), 0, 'anon cannot read support_sessions');
ROLLBACK;

-- =============================================================================
-- SECTION 8 — Notification recipient scoping
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications WHERE recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'Student sees own notifications');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE recipient_user_id='00000000-0000-0000-0000-000000000021'), 0, 'Student cannot see peer notifications');
ROLLBACK;

-- =============================================================================
-- SECTION 9 — Gate pass parent-approval guard (fn_validate_parent_approval)
-- =============================================================================
BEGIN;
-- Parent 02 lacks can_approve_gate_pass; must not be allowed to set parent_approved_by.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin so RLS UPDATE passes; trigger still fires
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.gate_passes SET parent_approved_by='00000000-0000-0000-0000-000000000041', parent_approved_at=now()
       WHERE id='11111111-1111-1111-1111-11111111da02'$sql$,
  'Non-approver parent cannot approve gate pass');
-- Parent 01 IS a valid approver for student 01, but gp02 belongs to student 02 → still invalid
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.gate_passes SET parent_approved_by='00000000-0000-0000-0000-000000000040', parent_approved_at=now()
       WHERE id='11111111-1111-1111-1111-11111111da02'$sql$,
  'Approver parent for a different student is rejected');
ROLLBACK;

-- Parents can no longer approve / reject gate passes (the gp_parent_approve policy was dropped and every
-- pass goes straight to the Warden): even a linked guardian with can_approve_gate_pass matches no row.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02: not linked to Student 01
SELECT pg_temp.assert_eq(
  (WITH upd AS (
     UPDATE public.gate_passes SET status='APPROVED'
       WHERE id='11111111-1111-1111-1111-11111111da05' RETURNING 1
   ) SELECT count(*) FROM upd), 0,
  'Parent not linked to Student 01 cannot touch gp05');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01: linked + can_approve_gate_pass for Student 01
SELECT pg_temp.assert_eq(
  (WITH upd AS (
     UPDATE public.gate_passes SET status='PENDING_WARDEN', parent_approved_by='00000000-0000-0000-0000-000000000040', parent_approved_at=now()
       WHERE id='11111111-1111-1111-1111-11111111da05' RETURNING 1
   ) SELECT count(*) FROM upd), 0,
  'Linked parent can no longer approve a gate pass (no parent UPDATE policy)');
SELECT pg_temp.assert_eq(
  (WITH upd AS (
     UPDATE public.gate_passes SET status='REJECTED'
       WHERE id='11111111-1111-1111-1111-11111111da05' RETURNING 1
   ) SELECT count(*) FROM upd), 0,
  'Linked parent can no longer reject a gate pass');
ROLLBACK;

-- =============================================================================
-- SECTION 9B — Guardian self-update policy + column guard trigger
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01, owns guardian d001
DO $$ BEGIN
  UPDATE public.guardians SET full_name='Parent 01 Updated', occupation='Engineer'
    WHERE id='11111111-1111-1111-1111-11111111d001';
  RAISE NOTICE 'OK  [Parent can self-edit own guardian name/occupation]';
END $$;
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.guardians SET phone='+911999999999' WHERE id='11111111-1111-1111-1111-11111111d001'$sql$,
  'Parent cannot self-edit their own guardian phone (staff-only, SSO identity anchor)');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.guardians SET portal_access_enabled=false WHERE id='11111111-1111-1111-1111-11111111d001'$sql$,
  'Parent cannot self-edit portal_access_enabled');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02, does not own guardian d001
SELECT pg_temp.assert_eq(
  (WITH upd AS (
     UPDATE public.guardians SET full_name='Hijacked' WHERE id='11111111-1111-1111-1111-11111111d001' RETURNING 1
   ) SELECT count(*) FROM upd), 0,
  'Parent cannot edit a guardian row that is not their own (RLS blocks the row match)');
ROLLBACK;

-- =============================================================================
-- SECTION 10 — Complaint reopen window guard
-- Staff no longer reopen directly (the student does, inside the window; an Admin holding the
-- dedicated override permission uses fn_admin_reopen_complaint — see complaint_reopen_override_tests.sql).
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
-- cp05 has reopen_until = now()+44h → within window, but Admin A has no override permission
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET status='REOPENED' WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$,
  'Admin cannot directly reopen a RESOLVED complaint, even inside the 48h window');
-- Force reopen_until into the past and try again → must fail
UPDATE public.complaints SET status='RESOLVED', resolved_at=now()-interval '3 days', reopen_until=now()-interval '1 day' WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET status='REOPENED' WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$,
  'Complaint reopen rejected after 48h window');
ROLLBACK;

-- =============================================================================
-- SECTION 10b — Complaint reopen as the actual STUDENT owner (not admin).
-- fn_complaints_guard_self_update must allow this one specific transition
-- while still blocking a student from sneaking other column changes through
-- alongside it, and still blocking reopen once the window has lapsed.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03, owns cp05
-- cp05 is seeded RESOLVED with reopen_until = now()+44h → within window.
UPDATE public.complaints SET status='REOPENED' WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111ca05' AND status='REOPENED'),
  1, 'Student can reopen own RESOLVED complaint within 48h window');
ROLLBACK; -- undoes the reopen; fixture state is untouched for the next block

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin resets fixture state
UPDATE public.complaints SET status='RESOLVED', resolved_at=now(), reopen_until=now()-interval '1 day'
  WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03 again
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET status='REOPENED' WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$,
  'Student reopen rejected after 48h window');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
UPDATE public.complaints SET status='RESOLVED', resolved_at=now(), reopen_until=now()+interval '44 hours'
  WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03 again
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET status='REOPENED', resolution_summary='rewritten by student'
       WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$,
  'Student cannot bundle a staff-controlled column change into a reopen');
ROLLBACK;

-- =============================================================================
-- SECTION 10c — Student can rate the resolution of their own complaint.
-- rating/rating_comment are deliberately NOT in fn_complaints_guard_self_update's
-- blocked-column list, so this must succeed for RESOLVED/CLOSED complaints the
-- student owns, be rejected for complaints they don't own, and still respect the
-- rating CHECK (1..5) constraint.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03, owns cp05 (RESOLVED)
UPDATE public.complaints SET rating=4, rating_comment='Quick fix, thanks!'
  WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.complaints
    WHERE id='11111111-1111-1111-1111-11111111ca05' AND rating=4 AND rating_comment='Quick fix, thanks!'),
  1, 'Student can rate their own resolved complaint');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET rating=6 WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$,
  'Rating outside 1-5 is rejected by the CHECK constraint');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, does NOT own cp05
UPDATE public.complaints SET rating=1, rating_comment='not mine to rate'
  WHERE id='11111111-1111-1111-1111-11111111ca05';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.complaints
    WHERE id='11111111-1111-1111-1111-11111111ca05' AND rating_comment='not mine to rate'),
  0, 'Student cannot rate a complaint that is not their own (RLS USING excludes the row)');
ROLLBACK;

-- =============================================================================
-- SECTION 10d — Student/parent can read the bed/room/floor/block referenced by
-- their own (student's) allocation, but not someone else's.
-- Allocation a1 (student 01, profile ..020) → bed e001/room c001/floor f001/block b001.
-- Allocation a2 (student 02, profile ..021) → bed e002 (same room/floor/block as a1).
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e001'),
  1, 'Student can read their own allocation''s bed');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.rooms WHERE id='11111111-1111-1111-1111-11111111c001'),
  1, 'Student can read their own allocation''s room');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.floors WHERE id='11111111-1111-1111-1111-11111111f001'),
  1, 'Student can read their own allocation''s floor');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.blocks WHERE id='11111111-1111-1111-1111-11111111b001'),
  1, 'Student can read their own allocation''s block');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e002'),
  0, 'Student cannot read a bed from someone else''s allocation');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01, linked to Student 01
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e001'),
  1, 'Linked parent can read their child''s allocation bed');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e002'),
  0, 'Parent cannot read a bed from a student they are not linked to');
ROLLBACK;

-- =============================================================================
-- SECTION 11 — Phase 13 hardening: tenants / organizations / properties /
-- subscriptions cross-tenant isolation + tenants status-column trigger guard.
--
-- Sandbox note: this section requires seeded auth.users rows for
-- admin_A (..010) and admin_B (..100) because role_assignments FKs
-- into auth.users. The Phase 12 seed is expected to create these.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A

-- Cross-tenant SELECT on the tightened tables must return zero.
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.properties    WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B properties');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.organizations WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B organizations');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.subscriptions WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B subscriptions');
-- Tenant row for B must also be filtered out (SELECT scope no longer includes is_tenant_member of other tenants).
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenants WHERE id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B row');

-- Positive: own tenant remains fully visible.
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.properties    WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A properties');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.organizations WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A organizations');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.subscriptions WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A subscription');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenants       WHERE id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees own tenant row');

-- Cross-tenant UPDATE on tenants must affect 0 rows (RLS filters), not raise.
WITH u AS (
  UPDATE public.tenants SET display_name='HACKED-BY-A'
   WHERE id='22222222-2222-2222-2222-222222222222'
   RETURNING 1
)
SELECT pg_temp.assert_eq((SELECT count(*) FROM u), 0, 'AdminA update against Tenant B affects 0 rows');

-- Status-column trigger: HOSTEL_ADMIN must NOT be able to change status/onboarding/suspended_at/cancelled_at on own tenant.
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.tenants SET status='SUSPENDED' WHERE id='11111111-1111-1111-1111-111111111111'$sql$,
  'HOSTEL_ADMIN blocked from changing tenants.status');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.tenants SET onboarding_status='PENDING' WHERE id='11111111-1111-1111-1111-111111111111'$sql$,
  'HOSTEL_ADMIN blocked from changing tenants.onboarding_status');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.tenants SET suspended_at=now() WHERE id='11111111-1111-1111-1111-111111111111'$sql$,
  'HOSTEL_ADMIN blocked from setting tenants.suspended_at');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.tenants SET cancelled_at=now() WHERE id='11111111-1111-1111-1111-111111111111'$sql$,
  'HOSTEL_ADMIN blocked from setting tenants.cancelled_at');

-- Benign column change (display_name) on own tenant must still succeed for HOSTEL_ADMIN.
UPDATE public.tenants SET display_name = display_name WHERE id='11111111-1111-1111-1111-111111111111';

-- Plans: HOSTEL_ADMIN cannot mutate SaaS pricing.
DO $$ DECLARE r int; BEGIN
  UPDATE public.plans SET price_paise = price_paise + 0 WHERE 1=1;
  GET DIAGNOSTICS r = ROW_COUNT;
  IF r <> 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL [HOSTEL_ADMIN cannot write plans]: expected 0 rows, got %', r;
  END IF;
  RAISE NOTICE 'OK  [HOSTEL_ADMIN cannot write plans] rows_affected=0';
END $$;
ROLLBACK;

-- SUPER_ADMIN counter-check: status column changes must succeed.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
UPDATE public.tenants SET status='SUSPENDED', suspended_at=now() WHERE id='11111111-1111-1111-1111-111111111111';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenants WHERE id='11111111-1111-1111-1111-111111111111' AND status='SUSPENDED'), 1, 'SUPER_ADMIN can change tenants.status');
ROLLBACK;

-- =============================================================================
-- SECTION 12 — fn_assign_hostel_admin (Super Admin → Tenants → Assign
-- Hostel Admin). Property A1 = 11111111-1111-1111-1111-11111111a001
-- (Tenant A); Tenant B property = 22222222-2222-2222-2222-22222222a001.
-- =============================================================================

-- Non-SUPER_ADMIN (even an existing HOSTEL_ADMIN of the target tenant)
-- cannot perform this platform-level assignment.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_assign_hostel_admin(
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000013',
    NULL)$sql$,
  'Non-SUPER_ADMIN cannot call fn_assign_hostel_admin');
ROLLBACK;

-- Cross-tenant assignment is denied: Tenant A grant with a Tenant B property.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_assign_hostel_admin(
    '11111111-1111-1111-1111-111111111111',
    '00000000-0000-0000-0000-000000000013',
    '22222222-2222-2222-2222-22222222a001')$sql$,
  'Cross-tenant property is rejected by fn_assign_hostel_admin');
ROLLBACK;

-- SUPER_ADMIN can assign an existing Tenant A member (accountant_A) as
-- Hostel Admin, scoped to Property A1; the grantee immediately has
-- HOSTEL_ADMIN permissions for that property (is_hostel_admin flips true),
-- and an audit_logs row is written in the same transaction (checked by
-- resetting to the underlying superuser role, since audit_logs SELECT is
-- hidden — USING (false) — for the authenticated role by design).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
SELECT public.fn_assign_hostel_admin(
  '11111111-1111-1111-1111-111111111111',
  '00000000-0000-0000-0000-000000000013',
  '11111111-1111-1111-1111-11111111a001');
-- Role helpers answer a client only about itself (20261208092700), so the check runs as postgres.
RESET ROLE;
SELECT pg_temp.assert_eq(
  (SELECT public.is_hostel_admin(
    '00000000-0000-0000-0000-000000000013',
    '11111111-1111-1111-1111-111111111111',
    '11111111-1111-1111-1111-11111111a001')::int),
  1, 'Newly-assigned user has HOSTEL_ADMIN for the correct property');
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.audit_logs
    WHERE action = 'HOSTEL_ADMIN_ASSIGNED_BY_SUPER_ADMIN'
      AND effective_user_id = '00000000-0000-0000-0000-000000000013'),
  1, 'Audit log recorded for the Hostel Admin assignment');
ROLLBACK; -- undoes both the grant and the audit row; fixture stays intact

-- =============================================================================
-- SECTION 13 — Parent notices access, relationship-gated (NOT tenant_memberships)
--
-- Guards the "notices read by linked parent" policy added in
-- 20260812100000_parent_notice_access_policy.sql. Parent01 (profile ..040)
-- is linked via student_guardians to Student 01, whose property is A1
-- (..a001). The seed's blanket tenant_memberships bulk-insert (range
-- ..010-..04f) happens to also cover Parent01/02/03's profiles for
-- convenience elsewhere in this suite — which would let the *old*
-- tenant-membership policy paper over a missing relationship-based grant.
-- To actually prove the new policy (not that pre-existing row) is what
-- grants access, Parent01's tenant_membership row is deleted for the
-- duration of this transaction before assuming their identity.
-- =============================================================================
BEGIN;
DELETE FROM public.tenant_memberships
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000040';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.tenant_memberships WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000040'),
  0, 'Sanity: Parent01 tenant_membership row removed for this test');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (no tenant_membership), linked to Student 01 @ Property A1

-- Positive: sees the PUBLISHED, audience=ALL notice for their linked child's property.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c01'),
  1, 'Parent01 (no tenant_membership) can read PUBLISHED/ALL notice for linked child''s property');

-- Negative: audience_type=STUDENTS notice on the SAME property must stay hidden.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c05'),
  0, 'Parent01 cannot read STUDENTS-only notice even on own child''s property');

-- Negative: DRAFT (unpublished) notice on the SAME property must stay hidden.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c04'),
  0, 'Parent01 cannot read DRAFT notice on own child''s property');

-- Negative: cross-property denial — audience=ALL/PUBLISHED but a DIFFERENT property (A2), not linked.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE property_id='11111111-1111-1111-1111-11111111a002'),
  0, 'Parent01 cannot read notices for a property their child is not in (cross-property denial)');

-- Negative: cross-tenant denial.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE tenant_id='22222222-2222-2222-2222-222222222222'),
  0, 'Parent01 cannot read Tenant B notices (cross-tenant denial)');
ROLLBACK;

-- Parent02 (view-only permissions elsewhere — can_pay_fees=false etc.) is still linked to
-- Student 02 @ Property A1 via an active student_guardians row: notices carry no per-guardian
-- permission flag (unlike attendance/gate events), so linkage alone must grant read access.
BEGIN;
DELETE FROM public.tenant_memberships
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000041';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02 (no tenant_membership)
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c01'),
  1, 'Parent02 (view-only elsewhere, no tenant_membership) can still read linked-property ALL notice');
ROLLBACK;

-- =============================================================================
-- SECTION 14 — Missing tenant-isolation pairs for seeded tables, plus the
-- private avatar reader set (20261023085038).
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B guardians');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.guardians WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A guardians');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B student_guardians');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A student_guardians');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B allocations');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.allocations WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A allocations');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B payments');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.payments WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A payments');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fee_plan_components WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'AdminA cannot see Tenant B fee_plan_components');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.fee_plan_components WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'AdminA sees Tenant A fee_plan_components');
ROLLBACK;

BEGIN;
SELECT pg_temp.assert_eq(
  (SELECT CASE WHEN public THEN 1 ELSE 0 END FROM storage.buckets WHERE id = 'avatars'),
  0,
  'avatars bucket is private'
);
ROLLBACK;

BEGIN;
-- Probe objects. Inserted as the table owner before assuming a role.
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000021/peer.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000028/other-property.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000013/accountant.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000012/warden-b.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000040/parent.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000101/tenant-b-student.jpg');

SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars'),
  0,
  'anon cannot read avatars'
);
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000021/peer.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000028/other-property.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000013/accountant.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000012/warden-b.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000040/parent.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000101/tenant-b-student.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 1, 'Student sees own avatar');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000021/%'), 0, 'Student cannot see a peer avatar');
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000013/accountant.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000040/parent.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000013/%'), 1, 'Accountant sees own avatar');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 0, 'Accountant cannot see a student avatar');
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000040/parent.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000040/%'), 1, 'Parent sees own avatar');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 0, 'Parent cannot see their child avatar');
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000028/other-property.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000012/warden-b.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000101/tenant-b-student.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden Block A, property A1
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 1, 'Warden sees a student avatar in their property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000012/%'), 1, 'Warden sees a staff avatar in their property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000028/%'), 0, 'Warden cannot see a student avatar in another property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000101/%'), 0, 'Warden cannot see another tenant avatar');
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg'),
  ('avatars', '00000000-0000-0000-0000-000000000101/tenant-b-student.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 1, 'Hostel admin sees an avatar in their tenant');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000101/%'), 0, 'Hostel admin cannot see another tenant avatar');
ROLLBACK;

BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('avatars', '00000000-0000-0000-0000-000000000020/self.jpg');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars' AND name LIKE '00000000-0000-0000-0000-000000000020/%'), 1, 'Super admin sees an avatar');
ROLLBACK;

-- =============================================================================
-- SECTION — Student KYC gate (20261029100000_student_kyc_verified_gate.sql)
-- Student 01 owns seeded gate pass da01 and complaints; the seed gives every
-- student one VERIFIED KYC document. Each state below flips that document's
-- status (as the superuser, between role switches) and re-checks access.
-- Profile (students row + KYC documents) must stay readable in every state.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, KYC VERIFIED
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'KYC verified: student sees own gate passes');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'KYC verified: student sees own complaints');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'KYC verified: student sees published notices');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications WHERE recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'KYC verified: student sees own notifications');
RESET ROLE;

UPDATE public.documents SET verification_status = 'PENDING'
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, KYC PENDING
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC pending: gate passes blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC pending: complaints blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC pending: invoices blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.attendance WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC pending: attendance blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'KYC pending: notices blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.mess_menus), 0, 'KYC pending: mess menus blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE recipient_user_id='00000000-0000-0000-0000-000000000020'), 0, 'KYC pending: notifications blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE profile_id='00000000-0000-0000-0000-000000000020'), 1, 'KYC pending: own profile row still readable');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001'), 1, 'KYC pending: own KYC documents still readable');
SELECT pg_temp.assert_throws($$INSERT INTO public.gate_passes (tenant_id, property_id, student_id, pass_number, reason, out_at, expected_in_at, status, requires_parent_approval, qr_token_hash, created_by) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','','x', now(), now()+interval '1 day','PENDING_WARDEN', false, repeat('a',64),'00000000-0000-0000-0000-000000000020')$$, 'KYC pending: cannot create gate pass');
RESET ROLE;

UPDATE public.documents SET verification_status = 'REJECTED', rejection_reason = 'blurry'
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, KYC REJECTED
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC rejected: gate passes blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC rejected: complaints blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'KYC rejected: notices blocked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001'), 1, 'KYC rejected: own KYC documents still readable (re-upload path)');
RESET ROLE;

-- One verified + one still-pending document is NOT verified.
UPDATE public.documents SET verification_status = 'VERIFIED', rejection_reason = NULL
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','COLLEGE_ID','kyc-documents','kyc-gate-test/second.pdf','second.pdf','application/pdf',1,'AVAILABLE','PENDING');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, mixed
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'KYC partly verified: still blocked');
RESET ROLE;

-- Approval of the last document restores access automatically.
UPDATE public.documents SET verification_status = 'VERIFIED'
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, all verified
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'KYC verified again: gate passes restored');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'KYC verified again: notices restored');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — KYC review notifications (20261029110000_kyc_review_student_notifications.sql)
-- Student 01's seeded KYC document is VERIFIED. Rejecting then approving it
-- (as the superuser, standing in for the staff UPDATE) must notify only
-- Student 01, once per review action, and the notice must stay readable while
-- the student is locked out of everything else.
-- =============================================================================
BEGIN;
UPDATE public.documents SET verification_status = 'REJECTED', rejection_reason = 'Photo is blurry',
    verified_at = now()
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='KYC_REJECTED' AND recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'KYC reject: exactly one notification to the student');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='KYC_REJECTED' AND payload->>'rejection_reason'='Photo is blurry' AND payload->>'document_type' IS NOT NULL AND payload->>'body' LIKE '%Photo is blurry%'), 1, 'KYC reject: notification carries document type and the entered reason');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type IN ('KYC_REJECTED','KYC_APPROVED') AND recipient_user_id IS DISTINCT FROM '00000000-0000-0000-0000-000000000020'), 0, 'KYC reject: nobody else is notified');

-- Re-saving the same status (e.g. editing the reason) is not a new review action.
UPDATE public.documents SET verification_status = 'REJECTED', rejection_reason = 'Still blurry'
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='KYC_REJECTED' AND recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'KYC reject: no duplicate on same-status update');

-- Locked (rejected) student still reads the KYC notice, but not other notifications.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='KYC_REJECTED'), 1, 'KYC rejected: student can read the rejection notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type NOT IN ('KYC_REJECTED','KYC_APPROVED')), 0, 'KYC rejected: other notifications stay gated');
RESET ROLE;
-- A different student cannot see it.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type IN ('KYC_REJECTED','KYC_APPROVED')), 0, 'KYC notice is not visible to another student');
RESET ROLE;

UPDATE public.documents SET verification_status = 'VERIFIED', rejection_reason = NULL, verified_at = now()
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='KYC_APPROVED' AND recipient_user_id='00000000-0000-0000-0000-000000000020' AND payload->>'verification_status'='VERIFIED'), 1, 'KYC approve: exactly one approval notification with status');
ROLLBACK;

-- =============================================================================
-- SECTION — KYC document validation (20261029120000_kyc_document_validation.sql)
-- Direct inserts as the student (the path that bypasses registerDocument) must
-- obey the per-type format/size rules. Existing rows are not revalidated.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','PHOTO','kyc-documents','t/p/students/x/PHOTO/a.pdf','a.pdf','application/pdf',1000,'AVAILABLE','PENDING')$$, 'KYC validation: PHOTO rejects PDF');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','PHOTO','kyc-documents','t/p/students/x/PHOTO/a.webp','a.webp','image/webp',1000,'AVAILABLE','PENDING')$$, 'KYC validation: PHOTO rejects WebP');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','AADHAAR','kyc-documents','t/p/students/x/AADHAAR/a.webp','a.webp','image/webp',1000,'AVAILABLE','PENDING')$$, 'KYC validation: AADHAAR rejects WebP');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','COLLEGE_ID','kyc-documents','t/p/students/x/COLLEGE_ID/a.gif','a.gif','image/gif',1000,'AVAILABLE','PENDING')$$, 'KYC validation: COLLEGE_ID rejects GIF');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','PASSPORT','kyc-documents','t/p/students/x/PASSPORT/a.pdf','a.pdf','application/pdf',1000,'AVAILABLE','PENDING')$$, 'KYC validation: unknown document type rejected');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','AADHAAR','kyc-documents','t/p/students/x/AADHAAR/a.pdf','a.pdf','application/pdf',5242881,'AVAILABLE','PENDING')$$, 'KYC validation: file over 5 MB rejected');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','AADHAAR','kyc-documents','t/p/students/x/AADHAAR/a.pdf','a.pdf','image/png',1000,'AVAILABLE','PENDING')$$, 'KYC validation: extension/MIME mismatch rejected');
SELECT pg_temp.assert_throws($$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','AADHAAR','kyc-documents','t/p/students/x/AADHAAR/a.png','a.exe','image/png',1000,'AVAILABLE','PENDING')$$, 'KYC validation: bad filename extension rejected');

-- Valid combinations still insert (rolled back with the transaction).
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','AADHAAR','kyc-documents','t/p/students/x/AADHAAR/ok.pdf','ok.pdf','application/pdf',5242880,'AVAILABLE','PENDING'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','COLLEGE_ID','kyc-documents','t/p/students/x/COLLEGE_ID/ok.JPG','ok.JPG','image/jpeg',1000,'AVAILABLE','PENDING'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','PHOTO','kyc-documents','t/p/students/x/PHOTO/ok.png','ok.png','image/png',1000,'AVAILABLE','PENDING'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','OTHER','kyc-documents','t/p/students/x/OTHER/ok.webp','ok.webp','image/webp',1000,'AVAILABLE','PENDING');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_id='11111111-1111-1111-1111-111111110001' AND storage_path LIKE 't/p/students/x/%'), 4, 'KYC validation: valid AADHAAR pdf / COLLEGE_ID jpg / PHOTO png / OTHER webp all accepted');
ROLLBACK;

-- Staff are never subject to the student KYC gate, even when a student's KYC is pending.
BEGIN;
UPDATE public.documents SET verification_status = 'PENDING'
  WHERE owner_type='STUDENT' AND owner_id='11111111-1111-1111-1111-111111110001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'HOSTEL_ADMIN unaffected by student KYC gate');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'HOSTEL_ADMIN still reads notices');
ROLLBACK;

-- =============================================================================
-- SECTION — Move-out / Give Notice workflow (20261030100000_move_out_notice_workflow.sql)
-- Fixtures (seed.sql): alloc a1 = Student 01 (profile ..020, Block A, ACTIVE),
-- a2 = Student 02 (profile ..021, invoice e02 balance 615000), a4 = Student 04
-- (profile ..023). Warden A (..011) = Block A, Warden B (..012) = Block B.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.assume_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','service_role',true);
  PERFORM set_config('request.jwt.claims', json_build_object('role','service_role')::text, true);
END $$;

-- 1) Student gives notice for own ACTIVE allocation: NOTICE_GIVEN, bed stays OCCUPIED,
--    notice details stored, admin + student notified.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1',
  (now() AT TIME ZONE 'Asia/Kolkata')::date + 7, 'Course finished', 'Leaving after exams');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a1' AND status='NOTICE_GIVEN' AND notice_given_at IS NOT NULL AND notice_reason='Course finished' AND requested_move_out_date IS NOT NULL AND closed_at IS NULL), 1, 'give_notice stores notice, allocation NOTICE_GIVEN and not closed');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e001' AND status='OCCUPIED'), 1, 'give_notice keeps bed OCCUPIED');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001' AND status='NOTICE_GIVEN'), 1, 'give_notice syncs student status');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='MOVE_OUT_NOTICE_SUBMITTED' AND recipient_user_id='00000000-0000-0000-0000-000000000010'), 1, 'admin notified of notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='MOVE_OUT_NOTICE_SUBMITTED' AND recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'student gets confirmation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='MOVE_OUT_NOTICE_SUBMITTED' AND tenant_id<>'11111111-1111-1111-1111-111111111111'), 0, 'notice notifications are tenant-scoped');
-- 3) duplicate notice prevented
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_throws($$SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 9, 'Again please', NULL)$$, 'duplicate notice rejected');
ROLLBACK;

-- 2) Student cannot give notice for another student's allocation; invalid input rejected
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_throws($$SELECT public.give_notice('11111111-1111-1111-1111-1111111100a2', (now() AT TIME ZONE 'Asia/Kolkata')::date + 7, 'Not mine', NULL)$$, 'student cannot give notice for another student');
SELECT pg_temp.assert_throws($$SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date - 3, 'Past date', NULL)$$, 'notice date in the past rejected');
SELECT pg_temp.assert_throws($$SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 7, '  ', NULL)$$, 'blank reason rejected');
-- direct writes stay blocked
SELECT pg_temp.assert_throws($$UPDATE public.students SET status='NOTICE_GIVEN' WHERE id='11111111-1111-1111-1111-111111110001'$$, 'student cannot set own status directly');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.allocations SET status='NOTICE_GIVEN' WHERE id='11111111-1111-1111-1111-1111111100a1'$sql$), 0, 'student cannot update allocations directly');
-- Parent / student cannot run move-out or activation
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'student cannot complete_move_out');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'parent cannot complete_move_out');
SELECT pg_temp.assert_throws($$SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 7, 'Parent attempt', NULL)$$, 'parent cannot give notice');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'anon cannot complete_move_out');
RESET ROLE;
-- Malformed JWT claims fail closed
SELECT set_config('role','authenticated',true);
SELECT set_config('request.jwt.claims','not-json',true);
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'malformed claims cannot complete_move_out');
ROLLBACK;

-- 6) Authorization matrix for complete_move_out (+ 8 activate_allocation)
BEGIN;
UPDATE public.allocations SET status='PENDING_PAYMENT' WHERE id IN ('11111111-1111-1111-1111-1111111100a4','11111111-1111-1111-1111-1111111100a5');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000023'); -- Student 04
SELECT pg_temp.assert_throws($$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a4')$$, 'student cannot activate_allocation');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a4' AND status='PENDING_PAYMENT'), 1, 'allocation still PENDING_PAYMENT after student attempt');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent
SELECT pg_temp.assert_throws($$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a4')$$, 'parent cannot activate_allocation');
RESET ROLE;
-- PRM1 (20261209090100 §5): activate_allocation is no longer executable by any client role, payment
-- staff and the Hostel Admin included; it runs only inside record_manual_payment (definer) and the
-- service-role webhook paths.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant (payments_create default)
SELECT pg_temp.assert_sqlstate($$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a4')$$, '42501', 'payment staff cannot call activate_allocation directly');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_sqlstate($$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a4')$$, '42501', 'the admin cannot call activate_allocation directly either');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a4' AND status='PENDING_PAYMENT'), 1, 'allocation still PENDING_PAYMENT after the refused staff calls');
SELECT pg_temp.assume_service();
SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a5'); -- Razorpay webhook path
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a5' AND status='ACTIVE'), 1, 'service_role can activate_allocation (webhook)');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Admin of Tenant B
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'cross-tenant admin cannot complete_move_out');
SELECT pg_temp.assert_throws($$SELECT public.move_out_settlement('11111111-1111-1111-1111-1111111100a1')$$, 'cross-tenant admin cannot view settlement');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, no allocations_edit by default
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'warden without allocations_edit cannot complete_move_out');
RESET ROLE;
UPDATE public.role_assignments SET permissions = '{"allocations_edit": true}'::jsonb
  WHERE user_id IN ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000012');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden B has the permission but Block B scope
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'warden of another block cannot complete_move_out');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 3)$$, 'future move-out date rejected');
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100c1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'CLOSED allocation cannot be moved out again');
RESET ROLE;
ROLLBACK;

-- 7/11/12/13) Authorized warden completes move-out: invoice-wise deposit deduction capped at the
-- real ledger balance, bed released once, notifications, second call rejected.
BEGIN;
INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, reference_type, description)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','DEPOSIT_RECEIVED',1500000,'CREDIT','ALLOCATION','test deposit');
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-111111110e91','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','INV-MO-0001', current_date - 20, current_date - 10, 'OVERDUE', 200000, 200000, 0, 200000);
UPDATE public.role_assignments SET permissions = '{"allocations_edit": true}'::jsonb WHERE user_id = '00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT public.give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1, 'Course finished', NULL);
RESET ROLE;
-- earliest_move_out_date counts from notice_given_at and does not drift between calls
UPDATE public.allocations SET notice_period_days = 30, notice_given_at = now() - interval '10 days' WHERE id='11111111-1111-1111-1111-1111111100a1';
SELECT pg_temp.assert_eq((SELECT (public.earliest_move_out_date('11111111-1111-1111-1111-1111111100a1') = (((now() - interval '10 days') AT TIME ZONE 'Asia/Kolkata')::date + 30))::int), 1, 'earliest_move_out_date starts from notice_given_at');
SELECT pg_temp.assert_eq((SELECT (public.earliest_move_out_date('11111111-1111-1111-1111-1111111100a1') = public.earliest_move_out_date('11111111-1111-1111-1111-1111111100a1'))::int), 1, 'earliest_move_out_date is stable across calls');
UPDATE public.allocations SET notice_period_days = 0 WHERE id='11111111-1111-1111-1111-1111111100a1';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (Block A, allocations_edit)
SELECT pg_temp.assert_eq((public.move_out_settlement('11111111-1111-1111-1111-1111111100a1')->>'planned_deduction_paise')::bigint, 200000, 'settlement previews invoice-wise deduction');
SELECT pg_temp.assert_eq((public.move_out_settlement('11111111-1111-1111-1111-1111111100a1')->>'refundable_paise')::bigint, 1300000, 'settlement refundable = balance - deduction');
SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a1' AND status='CLOSED' AND closed_at IS NOT NULL), 1, 'move-out closes allocation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001' AND status='MOVED_OUT'), 1, 'move-out sets student MOVED_OUT');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e001' AND status='VACANT'), 1, 'move-out releases bed');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e91' AND balance_paise=0 AND status='PAID' AND deposit_adjusted_paise=200000 AND paid_paise=0), 1, 'invoice settled from deposit (no fake payment)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE invoice_id='11111111-1111-1111-1111-111111110e91'), 0, 'no payment row invented for deposit settlement');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a1' AND entry_type='DEDUCTION' AND amount_paise=200000 AND reference_id='11111111-1111-1111-1111-111111110e91'), 1, 'one invoice-wise DEDUCTION entry');
SELECT pg_temp.assert_eq((SELECT SUM(CASE WHEN direction='CREDIT' THEN amount_paise ELSE -amount_paise END)::bigint FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a1'), 1300000, 'deposit ledger balance after deduction');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='MOVE_OUT_COMPLETED' AND recipient_user_id IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010')), 2, 'move-out completion notifies student and admin');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'second move-out call rejected (no double deduction / bed release)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a1' AND entry_type='DEDUCTION'), 1, 'still exactly one DEDUCTION after retry');
-- Deposit refund runs through maker-checker: initiator cannot approve own refund; amounts capped at ledger balance
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant initiates
INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-11111111af01','', 700000, 'Deposit refund at move-out','BANK_TRANSFER','PENDING_VERIFICATION','00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-1111111100a1', true);
SELECT pg_temp.assert_throws($$INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-11111111af01','', 600000, 'Too much','BANK_TRANSFER','PENDING_VERIFICATION','00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-1111111100a1', true)$$, 'deposit refunds in flight cannot exceed ledger balance / payment');
SELECT pg_temp.assert_throws($$INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-11111111af03','', 1000, 'Wrong payment owner','BANK_TRANSFER','PENDING_VERIFICATION','00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-1111111100a1', true)$$, 'deposit refund must use the student''s own payment');
RESET ROLE;
SELECT pg_temp.assert_throws($$UPDATE public.refunds SET status='APPROVED', approved_by=initiated_by WHERE requires_deposit_clearance AND allocation_id='11111111-1111-1111-1111-1111111100a1'$$, 'refund initiator cannot approve own deposit refund');
-- Deposit debit can never exceed the real ledger balance
SELECT pg_temp.assert_throws($$INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, description) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','DEDUCTION', 9999999, 'DEBIT', 'overdraw')$$, 'ledger DEDUCTION beyond balance rejected');
ROLLBACK;

-- 12/13) Dues exceed deposit: deduction capped at balance, remainder stays outstanding on the invoice,
-- and cannot be collected twice (payment capped at remaining balance).
BEGIN;
INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, reference_type, description)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-1111111100a2','DEPOSIT_RECEIVED',100000,'CREDIT','ALLOCATION','small deposit');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a2', (now() AT TIME ZONE 'Asia/Kolkata')::date);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT balance_paise FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e02'), 515000, 'shortfall stays outstanding on the invoice');
SELECT pg_temp.assert_eq((SELECT deposit_adjusted_paise FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e02'), 100000, 'only the real deposit balance was applied');
SELECT pg_temp.assert_eq((SELECT SUM(CASE WHEN direction='CREDIT' THEN amount_paise ELSE -amount_paise END)::bigint FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2'), 0, 'ledger balance never negative');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_throws($$SELECT public.record_manual_payment('11111111-1111-1111-1111-111111110e02','CASH',515001,NULL,NULL,NULL)$$, 'cannot collect more than the remaining balance');
SELECT public.record_manual_payment('11111111-1111-1111-1111-111111110e02','CASH',515000,NULL,NULL,NULL);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e02' AND balance_paise=0 AND status='PAID'), 1, 'invoice PAID once shortfall is collected (deposit adjustment honoured by recompute)');
ROLLBACK;

-- 15) A failure part-way through move-out leaves nothing half-applied.
BEGIN;
INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, reference_type, description)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-1111111100a2','DEPOSIT_RECEIVED',100000,'CREDIT','ALLOCATION','small deposit');
CREATE FUNCTION public.zz_fail_moved_out() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.status = 'MOVED_OUT' THEN RAISE EXCEPTION 'simulated failure'; END IF; RETURN NEW; END $$;
CREATE TRIGGER zz_fail_moved_out BEFORE UPDATE ON public.students FOR EACH ROW EXECUTE FUNCTION public.zz_fail_moved_out();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_throws($$SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a2', (now() AT TIME ZONE 'Asia/Kolkata')::date)$$, 'move-out failure is raised');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='ACTIVE'), 1, 'failed move-out leaves allocation ACTIVE');
SELECT pg_temp.assert_eq((SELECT balance_paise FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e02'), 615000, 'failed move-out leaves invoice untouched');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEDUCTION'), 0, 'failed move-out writes no ledger deduction');
ROLLBACK;

-- service_role may complete a move-out (automation path)
BEGIN;
SELECT pg_temp.assume_service();
SELECT public.complete_move_out('11111111-1111-1111-1111-1111111100a3', (now() AT TIME ZONE 'Asia/Kolkata')::date);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a3' AND status='CLOSED'), 1, 'service_role can complete_move_out');
ROLLBACK;

-- =============================================================================
-- SECTION — Property staff roster (20261203090000_property_staff_roster.sql)
--   Hostel Admin of the tenant: full access; Warden of the property: read-only;
--   other property / other tenant / accountant / student / parent: nothing.
-- =============================================================================
BEGIN;
-- Seed (as postgres): one roster row in property A1, one in property A2.
INSERT INTO public.property_staff (id, tenant_id, property_id, full_name, designation, block_id, shift_name, shift_start, shift_end)
VALUES
  ('11111111-1111-1111-1111-1111111150a1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Roster A1 Caretaker','CARETAKER','11111111-1111-1111-1111-11111111b001','Day','08:00','16:00'),
  ('11111111-1111-1111-1111-1111111150a2','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','Roster A2 Security','SECURITY',NULL,'Night','20:00','08:00');
INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111111150a1', current_date, 'PRESENT');

-- Same-tenant Hostel Admin: sees both properties, can add / edit / soft-delete; writes are audited.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id IN ('11111111-1111-1111-1111-1111111150a1','11111111-1111-1111-1111-1111111150a2')), 2, 'AdminA sees roster rows of every own property');
INSERT INTO public.property_staff (id, tenant_id, property_id, full_name, designation, work_area)
VALUES ('11111111-1111-1111-1111-1111111150a3','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Roster A1 Housekeeping','HOUSEKEEPING','All Blocks');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.property_staff SET status='ON_LEAVE' WHERE id='11111111-1111-1111-1111-1111111150a3'$sql$), 1, 'AdminA can update a roster row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff_attendance WHERE staff_id='11111111-1111-1111-1111-1111111150a1'), 1, 'AdminA sees staff attendance');
INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111111150a3', current_date, 'ON_LEAVE');
SELECT pg_temp.assert_throws($sql$DELETE FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a3'$sql$, 'roster has no hard DELETE (soft delete only)');
-- Integrity: block of another property, moving property, foreign staff in attendance, non-staff login link.
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, block_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','Wrong Block','OTHER','11111111-1111-1111-1111-11111111b001')$sql$, 'roster block must belong to the property');
SELECT pg_temp.assert_throws($sql$UPDATE public.property_staff SET property_id='11111111-1111-1111-1111-11111111a002' WHERE id='11111111-1111-1111-1111-1111111150a1'$sql$, 'roster row cannot move to another property');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','11111111-1111-1111-1111-1111111150a1', current_date, 'PRESENT')$sql$, 'attendance staff must belong to the same property');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, user_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Linked Student','WARDEN','00000000-0000-0000-0000-000000000020')$sql$, 'roster can only link a Warden/Accountant login of the tenant');
-- Linked login: must hold the row's role for THIS property; re-checked when the role changes.
INSERT INTO public.property_staff (id, tenant_id, property_id, full_name, designation, user_id)
VALUES ('11111111-1111-1111-1111-1111111150a4','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Warden BlockA','WARDEN','00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a4' AND user_id='00000000-0000-0000-0000-000000000011'), 1, 'AdminA can link a Warden login of this property');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, user_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','Warden Elsewhere','WARDEN','00000000-0000-0000-0000-000000000011')$sql$, 'login of another property cannot be linked');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, user_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Warden As Accountant','ACCOUNTANT','00000000-0000-0000-0000-000000000012')$sql$, 'linked login role must match the roster role');
SELECT pg_temp.assert_throws($sql$UPDATE public.property_staff SET designation='CARETAKER' WHERE id='11111111-1111-1111-1111-1111111150a4'$sql$, 'linked row role cannot drift from the login role');
-- Attendance marks: status / note can be corrected (audited); staff / day cannot be re-pointed.
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.property_staff_attendance SET note='Came late' WHERE staff_id='11111111-1111-1111-1111-1111111150a1' AND attendance_date=current_date$sql$), 1, 'AdminA can correct a staff attendance note');
SELECT pg_temp.assert_throws($sql$UPDATE public.property_staff_attendance SET attendance_date=current_date - 1 WHERE staff_id='11111111-1111-1111-1111-1111111150a1' AND attendance_date=current_date$sql$, 'attendance mark cannot move to another day');
SELECT pg_temp.assert_throws($sql$UPDATE public.property_staff_attendance SET staff_id='11111111-1111-1111-1111-1111111150a4' WHERE staff_id='11111111-1111-1111-1111-1111111150a1' AND attendance_date=current_date$sql$, 'attendance mark cannot move to another staff member');
UPDATE public.property_staff SET deleted_at = now() WHERE id='11111111-1111-1111-1111-1111111150a3';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a3' AND deleted_by='00000000-0000-0000-0000-000000000010'), 1, 'soft delete records deleted_by');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE entity_type='property_staff' AND entity_id='11111111-1111-1111-1111-1111111150a3' AND actor_user_id='00000000-0000-0000-0000-000000000010' AND action IN ('STAFF_ADDED','STAFF_STATUS_CHANGED','STAFF_REMOVED')), 3, 'roster add / status change / removal audited');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.audit_logs WHERE entity_type='property_staff_attendance' AND action='STAFF_ATTENDANCE_MARKED' AND actor_user_id='00000000-0000-0000-0000-000000000010'), 1, 'staff attendance marks audited');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE entity_type='property_staff_attendance' AND action='STAFF_ATTENDANCE_CHANGED' AND actor_user_id='00000000-0000-0000-0000-000000000010'), 1, 'note-only attendance correction audited');

-- Cross-tenant Hostel Admin: sees nothing, cannot write into Tenant A.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'AdminB cannot see Tenant A roster');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff_attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'AdminB cannot see Tenant A staff attendance');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Intruder','OTHER')$sql$, 'AdminB cannot add staff to Tenant A');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.property_staff SET full_name='Hijacked' WHERE id='11111111-1111-1111-1111-1111111150a1'$sql$), 0, 'AdminB cannot edit Tenant A roster');
-- Integrity errors must not leak across tenants: even a "wrong block" / "not a login"
-- insert into Tenant A fails with the generic permission error, before any lookup.
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, block_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','Probe Block','OTHER','11111111-1111-1111-1111-11111111b001')$sql$, '42501', 'AdminB block probe gets a generic 42501');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, user_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Probe Login','WARDEN','00000000-0000-0000-0000-000000000011')$sql$, '42501', 'AdminB login probe gets a generic 42501');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','11111111-1111-1111-1111-1111111150a1', current_date, 'PRESENT')$sql$, '42501', 'AdminB attendance probe gets a generic 42501');
RESET ROLE;

-- Warden of property A1: read-only, own property only.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a1'), 1, 'WardenA reads roster of own property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a2'), 0, 'WardenA cannot read roster of another property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff WHERE id='11111111-1111-1111-1111-1111111150a3'), 0, 'WardenA does not see soft-deleted staff');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff_attendance WHERE staff_id='11111111-1111-1111-1111-1111111150a1'), 1, 'WardenA reads staff attendance of own property');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Warden Added','OTHER')$sql$, 'WardenA cannot add roster staff');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.property_staff SET status='INACTIVE' WHERE id='11111111-1111-1111-1111-1111111150a1'$sql$), 0, 'WardenA cannot edit roster staff');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111111150a1', current_date - 1, 'PRESENT')$sql$, 'WardenA cannot mark staff attendance');
RESET ROLE;

-- Accountant / Student / Parent / anon: no access.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff), 0, 'Accountant cannot see the staff roster');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff), 0, 'Student cannot see the staff roster');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff_attendance), 0, 'Student cannot see staff attendance');
SELECT pg_temp.assert_throws($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Student Added','OTHER')$sql$, 'Student cannot add roster staff');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.property_staff (tenant_id, property_id, full_name, designation, user_id) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Probe Login','ACCOUNTANT','00000000-0000-0000-0000-000000000013')$sql$, '42501', 'Student login probe gets a generic 42501');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.property_staff), 0, 'Parent cannot see the staff roster');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_throws($sql$SELECT count(*) FROM public.property_staff$sql$, 'anon has no access to the staff roster');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — Students tab admin flows (20261204090000_students_tab_admin_flows.sql)
--   fn_set_student_review_status, fn_add_student_charge, fn_admit_student,
--   fn_staff_give_notice. Student 15 (..000f, profile ..02e) is the seeded
--   APPLICANT in property A2 with no allocation; Student 01 (..0001) is ACTIVE on
--   allocation a1 (bed e001, block b001). Bed e007 (A-201) is vacant.
-- =============================================================================

-- 1) Review status: same-tenant admin walks the allowed edges; every move audited.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'VERIFIED', NULL);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-11111111000f' AND status='VERIFIED'), 1, 'AdminA can mark an applicant verified');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'REJECTED', 'no')$$, '23514', 'reject needs a reason of 3+ characters');
SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'REJECTED', 'Documents not provided');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-11111111000f' AND status='REJECTED' AND metadata->'review'->>'reason'='Documents not provided'), 1, 'AdminA can reject with a reason (stored in metadata.review)');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'VERIFIED', NULL)$$, '23514', 'REJECTED -> VERIFIED is not an allowed edge');
SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'APPLICANT', NULL);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-11111111000f' AND status='APPLICANT'), 1, 'AdminA can restore a rejected student to applicant');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'ACTIVE', NULL)$$, '23514', 'ACTIVE can never be set through review status');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-111111110001', 'REJECTED', 'Not allowed')$$, '23514', 'an ACTIVE student cannot be rejected');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='STUDENT_STATUS_CHANGED' AND entity_id='11111111-1111-1111-1111-11111111000f' AND actor_user_id='00000000-0000-0000-0000-000000000010'), 3, 'every review-status move is audited');
ROLLBACK;

-- 2) Review status: cross-tenant admin, the student themself and a parent are refused
--    with the same generic 42501 (no existence leak).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'VERIFIED', NULL)$$, '42501', 'AdminB cannot change a Tenant A student status');
SELECT pg_temp.assume('00000000-0000-0000-0000-00000000002e'); -- Student 15 (own record)
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-11111111000f', 'VERIFIED', NULL)$$, '42501', 'student cannot verify themselves');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_set_student_review_status('11111111-1111-1111-1111-111111110001', 'REJECTED', 'Parent attempt')$$, '42501', 'parent cannot change a student status');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-11111111000f' AND status='APPLICANT'), 1, 'refused calls leave the status untouched');
ROLLBACK;

-- 3) Opening-dues charge: accountant (unpaid, tied to the open allocation) and admin
--    (paid offline in the same transaction, no allocation, student NOT activated).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- ACCOUNTANT Tenant A
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 250000, current_date + 10, 'Admission fee');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 500000, current_date + 7, 'Back dues', 200000, 'UPI', 'UTR123456', NULL);
-- validation
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 500000, current_date, NULL, 100000, 'UPI', NULL, NULL)$$, 'UPI payment needs a reference');
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 500000, current_date, NULL, 100000, 'CHEQUE', '000123', NULL)$$, 'cheque payment needs a cheque date');
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 500000, current_date, NULL, 500001, 'CASH', NULL, NULL)$$, 'payment cannot exceed the amount due');
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 500000, current_date, NULL, 100000, 'CARD', NULL, NULL)$$, 'only offline payment modes are accepted');
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 0, current_date, NULL)$$, 'zero charge rejected');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110001' AND notes='Opening dues: Admission fee' AND status='ISSUED' AND balance_paise=250000 AND allocation_id='11111111-1111-1111-1111-1111111100a1' AND fee_plan_id IS NULL AND billing_period_start IS NULL AND invoice_number LIKE 'INV-%' AND created_by='00000000-0000-0000-0000-000000000013'), 1, 'accountant charge = ISSUED invoice on the open allocation, numbered by trigger');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-11111111000f' AND notes='Opening dues: Back dues' AND status='PARTIALLY_PAID' AND paid_paise=200000 AND balance_paise=300000 AND allocation_id IS NULL), 1, 'admin paid charge recomputes to PARTIALLY_PAID');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE student_id='11111111-1111-1111-1111-11111111000f' AND amount_paise=200000 AND mode='UPI' AND offline_reference='UTR123456' AND status='CAPTURED' AND notes='Recorded with opening dues' AND payment_number LIKE 'PMT-%'), 1, 'offline payment recorded with the charge');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-11111111000f' AND status='APPLICANT'), 1, 'paying opening dues never activates the student');
ROLLBACK;

-- 4) Paying a one-off (opening-dues, fee_plan_id NULL) invoice never activates a
--    PENDING_PAYMENT stay — neither a paid charge nor a later record_manual_payment
--    on an unpaid one. Paying the fee-plan invoice still does (positive control).
BEGIN;
UPDATE public.allocations SET status='PENDING_PAYMENT' WHERE id='11111111-1111-1111-1111-1111111100a2';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 0, 'precondition: no deposit credited on a2');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 100000, current_date, 'Paid at desk', 100000, 'CASH', NULL, NULL);
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 100000, current_date, NULL);
SELECT public.record_manual_payment((SELECT id FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110002' AND notes='Opening dues'), 'CASH', 40000, NULL, NULL, 'Part of the one-off');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110002' AND notes='Opening dues: Paid at desk' AND status='PAID' AND allocation_id='11111111-1111-1111-1111-1111111100a2'), 1, 'paid charge allowed while PENDING_PAYMENT (tied to the stay)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110002' AND notes='Opening dues' AND status='PARTIALLY_PAID'), 1, 'unpaid charge allowed, then part-paid (no note -> plain marker)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='PENDING_PAYMENT'), 1, 'paying one-off invoices leaves the allocation PENDING_PAYMENT');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 0, 'paying one-off invoices credits no deposit');
-- Positive control: a payment on the fee-plan invoice (e02, fee_plan_id fa01) activates.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.record_manual_payment('11111111-1111-1111-1111-111111110e02', 'CASH', 100000, NULL, NULL, 'Rent instalment');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='ACTIVE'), 1, 'paying the fee-plan invoice activates the stay');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 1, 'activation credits the deposit once');
ROLLBACK;

-- 4c) The SECURITY DEFINER helpers leak nothing to callers who could not add the charge.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_student_open_allocation_id('11111111-1111-1111-1111-111111110001')$$, 'P0002', 'student cannot probe their open allocation through the helper');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_student_open_allocation_id('11111111-1111-1111-1111-111111110001')$$, 'P0002', 'AdminB cannot probe a Tenant A allocation through the helper');
RESET ROLE;
ROLLBACK;

-- 4d) Idempotency: replaying fn_add_student_charge with the same request id returns
--     the ORIGINAL invoice + payment and writes no second invoice / payment.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 300000, current_date + 5, 'Idempotent', 100000, 'CASH', NULL, NULL, 'a1d00000-0000-4000-8000-000000000001');
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM (SELECT public.fn_add_student_charge('11111111-1111-1111-1111-11111111000f', 300000, current_date + 5, 'Idempotent', 100000, 'CASH', NULL, NULL, 'a1d00000-0000-4000-8000-000000000001') AS j) r
  WHERE (r.j ->> 'replayed')::boolean
    AND (r.j ->> 'invoice_id')::uuid = (SELECT id FROM public.invoices WHERE client_request_id='a1d00000-0000-4000-8000-000000000001')
    AND (r.j ->> 'payment_id')::uuid = (SELECT p.id FROM public.payments p JOIN public.invoices i ON i.id=p.invoice_id WHERE i.client_request_id='a1d00000-0000-4000-8000-000000000001')
    AND r.j ->> 'invoice_number' LIKE 'INV-%' AND r.j ->> 'payment_number' LIKE 'PMT-%'
), 1, 'replay returns the original invoice + payment, flagged replayed');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 300000, current_date + 5, 'Idempotent', NULL, NULL, NULL, NULL, 'a1d00000-0000-4000-8000-000000000001')$$, '23505', 'a request id cannot be reused for another student');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Idempotent'), 1, 'replay wrote no second invoice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments p JOIN public.invoices i ON i.id=p.invoice_id WHERE i.notes='Opening dues: Idempotent'), 1, 'replay recorded no second payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE client_request_id='a1d00000-0000-4000-8000-000000000001' AND paid_paise=100000 AND balance_paise=200000), 1, 'original invoice balance untouched by the replay');
ROLLBACK;

-- 4e) Idempotency: replaying fn_admit_student with the charge's request id returns the
--     original student / allocation / invoice / payment; nothing is admitted twice.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
  p_admission_number => 'ADM-R-0001', p_full_name => 'Replayed Student',
  p_bed_id => '11111111-1111-1111-1111-11111111e007', p_fee_plan_id => '11111111-1111-1111-1111-11111111fa01',
  p_opening_dues_paise => 150000, p_dues_note => 'Replay fee', p_payment_amount_paise => 50000, p_payment_mode => 'CASH',
  p_request_id => 'a1d00000-0000-4000-8000-000000000002');
-- The retry carries a freshly generated admission ID and the (now occupied) bed.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM (SELECT public.fn_admit_student(
    p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
    p_admission_number => 'ADM-R-0002', p_full_name => 'Replayed Student',
    p_bed_id => '11111111-1111-1111-1111-11111111e007', p_fee_plan_id => '11111111-1111-1111-1111-11111111fa01',
    p_opening_dues_paise => 150000, p_dues_note => 'Replay fee', p_payment_amount_paise => 50000, p_payment_mode => 'CASH',
    p_request_id => 'a1d00000-0000-4000-8000-000000000002') AS j) r
  WHERE (r.j ->> 'replayed')::boolean
    AND r.j ->> 'admission_number' = 'ADM-R-0001'
    AND (r.j ->> 'student_id')::uuid = (SELECT id FROM public.students WHERE admission_number='ADM-R-0001')
    AND (r.j ->> 'allocation_id')::uuid = (SELECT a.id FROM public.allocations a JOIN public.students s ON s.id=a.student_id WHERE s.admission_number='ADM-R-0001')
    AND (r.j ->> 'agreement_id') IS NOT NULL
    AND (r.j ->> 'invoice_id')::uuid = (SELECT id FROM public.invoices WHERE client_request_id='a1d00000-0000-4000-8000-000000000002')
    AND (r.j ->> 'payment_id') IS NOT NULL
), 1, 'admit replay returns the original admission, flagged replayed');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a002',
  p_admission_number => 'ADM-R-0003', p_full_name => 'Other Property', p_opening_dues_paise => 150000,
  p_request_id => 'a1d00000-0000-4000-8000-000000000002')$$, '23505', 'an admit request id cannot be replayed into another property');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE admission_number LIKE 'ADM-R-%'), 1, 'admit replay created no second student');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE bed_id='11111111-1111-1111-1111-11111111e007' AND status='PENDING_AGREEMENT'), 1, 'admit replay created no second allocation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Replay fee'), 1, 'admit replay wrote no second invoice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments p JOIN public.invoices i ON i.id=p.invoice_id WHERE i.notes='Opening dues: Replay fee'), 1, 'admit replay recorded no second payment');
ROLLBACK;

-- 5) Opening-dues charge: student and cross-tenant admin are refused; nothing is written.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (own record)
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 100000, current_date, 'Self charge')$$, '42501', 'student cannot add charges');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 100000, current_date, 'Cross tenant')$$, 'AdminB cannot charge a Tenant A student');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_throws($$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 100000, current_date, 'Parent charge')$$, 'parent cannot add charges');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes LIKE 'Opening dues%' AND student_id='11111111-1111-1111-1111-111111110001'), 0, 'refused charges write no invoice');
ROLLBACK;

-- 6) Admit: one transaction creates student + guardian + PENDING_AGREEMENT allocation
--    + SENT agreement + opening-dues invoice on that allocation; bed flipped by trigger.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
  p_admission_number => 'ADM-T-0001', p_full_name => 'Admitted Student', p_phone => '+919999000001',
  p_guardian_name => 'Admitted Parent', p_guardian_phone => '+919999000101', p_guardian_relationship => 'Mother',
  p_guardian_email => 'admitted.parent@hostylia.test', p_initial_status => 'VERIFIED',
  p_bed_id => '11111111-1111-1111-1111-11111111e007', p_fee_plan_id => '11111111-1111-1111-1111-11111111fa01',
  p_opening_dues_paise => 150000, p_dues_note => 'Admission fee');
SELECT pg_temp.assert_throws($$SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
  p_admission_number => 'ADM-T-0002', p_full_name => 'Second Student',
  p_bed_id => '11111111-1111-1111-1111-11111111e007', p_fee_plan_id => '11111111-1111-1111-1111-11111111fa01')$$, 'an allocated bed cannot be admitted into again');
SELECT pg_temp.assert_throws($$SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
  p_admission_number => 'ADM-T-0001', p_full_name => 'Duplicate Admission')$$, 'admission ID is unique per property');
SELECT pg_temp.assert_throws($$SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001',
  p_admission_number => 'ADM-T-0003', p_full_name => 'Active Student', p_initial_status => 'ACTIVE')$$, 'a new student cannot start ACTIVE');
SELECT pg_temp.assert_throws($$SELECT public.fn_admit_student(
  p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '22222222-2222-2222-2222-22222222a001',
  p_admission_number => 'ADM-T-0004', p_full_name => 'Wrong Property')$$, 'property must belong to the given tenant');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE admission_number='ADM-T-0001' AND property_id='11111111-1111-1111-1111-11111111a001' AND status='VERIFIED'), 1, 'admitted student created as VERIFIED');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians sg JOIN public.students s ON s.id=sg.student_id JOIN public.guardians g ON g.id=sg.guardian_id WHERE s.admission_number='ADM-T-0001' AND sg.relationship='Mother' AND sg.is_primary AND sg.is_emergency_contact AND g.email='admitted.parent@hostylia.test'), 1, 'primary guardian linked with relationship + email');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations a JOIN public.students s ON s.id=a.student_id JOIN public.agreements ag ON ag.id=a.agreement_id WHERE s.admission_number='ADM-T-0001' AND a.status='PENDING_AGREEMENT' AND a.bed_id='11111111-1111-1111-1111-11111111e007' AND a.rent_snapshot_paise=600000 AND a.deposit_snapshot_paise=1500000 AND ag.status='SENT'), 1, 'PENDING_AGREEMENT allocation + SENT agreement (rent from room, deposit from plan)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e007' AND status='OCCUPIED'), 1, 'bed flipped by the allocation trigger');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices i JOIN public.students s ON s.id=i.student_id JOIN public.allocations a ON a.id=i.allocation_id AND a.student_id=s.id WHERE s.admission_number='ADM-T-0001' AND i.notes='Opening dues: Admission fee' AND i.status='ISSUED' AND i.total_paise=150000), 1, 'opening dues invoiced on the new allocation');
ROLLBACK;

-- 7) Admit: student, parent and cross-tenant admin are refused.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_admit_student(p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001', p_admission_number => 'ADM-X-0001', p_full_name => 'Student Added')$$, '42501', 'student cannot admit students');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_admit_student(p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001', p_admission_number => 'ADM-X-0002', p_full_name => 'Parent Added')$$, '42501', 'parent cannot admit students');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_admit_student(p_tenant_id => '11111111-1111-1111-1111-111111111111', p_property_id => '11111111-1111-1111-1111-11111111a001', p_admission_number => 'ADM-X-0003', p_full_name => 'Cross Tenant')$$, '42501', 'AdminB cannot admit into Tenant A');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE admission_number LIKE 'ADM-X-%'), 0, 'refused admissions write nothing');
ROLLBACK;

-- 8) Staff notice: same rules as give_notice; wrong-block warden, student and other tenant refused.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (own allocation)
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 14, 'Student via staff RPC', NULL)$$, '42501', 'student cannot use the staff notice RPC');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden Block B (a1 is Block A)
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 14, 'Wrong block', NULL)$$, '42501', 'Warden of another block cannot record a notice');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 14, 'Cross tenant', NULL)$$, '42501', 'AdminB cannot record a Tenant A notice');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_throws($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 14, '  ', NULL)$$, 'staff notice needs a reason');
SELECT pg_temp.assert_throws($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date - 1, 'Past date', NULL)$$, 'staff notice date cannot be in the past');
SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 14, 'Told the warden in person', 'Leaving after exams');
SELECT pg_temp.assert_throws($$SELECT public.fn_staff_give_notice('11111111-1111-1111-1111-1111111100a1', (now() AT TIME ZONE 'Asia/Kolkata')::date + 20, 'Second notice', NULL)$$, 'only one notice per allocation');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a1' AND status='NOTICE_GIVEN' AND notice_reason='Told the warden in person' AND closed_at IS NULL), 1, 'staff notice moves allocation to NOTICE_GIVEN');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001' AND status='NOTICE_GIVEN'), 1, 'staff notice syncs student status');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE id='11111111-1111-1111-1111-11111111e001' AND status='OCCUPIED'), 1, 'staff notice keeps bed OCCUPIED');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type='MOVE_OUT_NOTICE_SUBMITTED' AND recipient_user_id='00000000-0000-0000-0000-000000000020'), 1, 'student notified of the recorded notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='MOVE_OUT_NOTICE_RECORDED_BY_STAFF' AND entity_id='11111111-1111-1111-1111-1111111100a1' AND actor_user_id='00000000-0000-0000-0000-000000000010'), 1, 'staff notice audited');
ROLLBACK;

-- =============================================================================
-- SECTION — Student self-update guard (20261204090100_fix_student_self_update_guard.sql)
--   A linked student holds a STUDENT role row; that must no longer count as "staff".
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments WHERE user_id='00000000-0000-0000-0000-000000000020' AND role='STUDENT' AND is_active), 1, 'precondition: Student 01 holds an active STUDENT role');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (own record)
SELECT pg_temp.assert_throws($$UPDATE public.students SET status='VERIFIED' WHERE id='11111111-1111-1111-1111-111111110001'$$, 'linked student cannot change own status');
SELECT pg_temp.assert_throws($$UPDATE public.students SET admission_number='HACKED-01' WHERE id='11111111-1111-1111-1111-111111110001'$$, 'linked student cannot change own admission number');
SELECT pg_temp.assert_throws($$UPDATE public.students SET deleted_at=now() WHERE id='11111111-1111-1111-1111-111111110001'$$, 'linked student cannot archive themselves');
SELECT pg_temp.assert_throws($$UPDATE public.students SET joined_at=current_date WHERE id='11111111-1111-1111-1111-111111110001'$$, 'linked student cannot change joined_at');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.students SET full_name='Student 01 Renamed' WHERE id='11111111-1111-1111-1111-111111110001'$sql$), 1, 'linked student can still edit own profile fields');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- staff are not restricted by the guard
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.students SET admission_number='ADM-0001-B' WHERE id='11111111-1111-1111-1111-111111110001'$sql$), 1, 'Hostel Admin can still change an admission number');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001' AND status='ACTIVE' AND deleted_at IS NULL AND full_name='Student 01 Renamed'), 1, 'only the allowed student edit landed');
ROLLBACK;

-- Agreements guard (now reached for linked students): signing a SENT agreement works
-- (acceptAgreementClickwrap's exact write); staff-controlled columns stay locked.
BEGIN;
INSERT INTO public.agreements (id, tenant_id, property_id, student_id, allocation_id, template_version, status, sent_at, signature_method)
VALUES ('11111111-1111-1111-1111-11111111a901','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','v1','SENT', now(),'CLICK_CONSENT');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (holds a STUDENT role row)
SELECT pg_temp.assert_throws($$UPDATE public.agreements SET void_reason='Student voided' WHERE id='11111111-1111-1111-1111-11111111a901'$$, 'linked student cannot set void_reason');
SELECT pg_temp.assert_throws($$UPDATE public.agreements SET deleted_at=now() WHERE id='11111111-1111-1111-1111-11111111a901'$$, 'linked student cannot soft-delete an agreement');
SELECT pg_temp.assert_throws($$UPDATE public.agreements SET template_version='v0' WHERE id='11111111-1111-1111-1111-11111111a901'$$, 'linked student cannot change the template version');
SELECT pg_temp.assert_throws($$UPDATE public.agreements SET status='VOID' WHERE id='11111111-1111-1111-1111-11111111a901'$$, 'linked student can only move an agreement to SIGNED');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.agreements SET status='SIGNED', signed_at=now(), signed_by_user_id='00000000-0000-0000-0000-000000000020', signature_method='CLICK_CONSENT', signature_evidence='{"accepted_at":"now","ip_address":"127.0.0.1","user_agent":"rls-test","document_hash":"abc123"}'::jsonb WHERE id='11111111-1111-1111-1111-11111111a901'$sql$), 1, 'linked student can sign their own SENT agreement');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.agreements WHERE id='11111111-1111-1111-1111-11111111a901' AND status='SIGNED' AND signed_by_user_id='00000000-0000-0000-0000-000000000020' AND void_reason IS NULL AND deleted_at IS NULL AND template_version='v1'), 1, 'only the signature landed');
ROLLBACK;

-- Gate-pass guard (now reached for linked students): QR re-issue and cancel work;
-- staff-controlled columns and any status other than CANCELLED are refused.
BEGIN;
UPDATE public.gate_passes SET status='APPROVED', warden_approved_by='00000000-0000-0000-0000-000000000011', warden_approved_at=now()
 WHERE id='11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (holds a STUDENT role row)
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.gate_passes SET qr_token_hash=repeat('b',64) WHERE id='11111111-1111-1111-1111-11111111da01'$sql$), 1, 'linked student can re-issue the QR of their APPROVED pass');
SELECT pg_temp.assert_throws($$UPDATE public.gate_passes SET expected_in_at=expected_in_at + interval '1 hour' WHERE id='11111111-1111-1111-1111-11111111da01'$$, 'linked student cannot extend expected_in_at');
SELECT pg_temp.assert_throws($$UPDATE public.gate_passes SET out_at=out_at - interval '1 hour' WHERE id='11111111-1111-1111-1111-11111111da01'$$, 'linked student cannot move out_at');
SELECT pg_temp.assert_throws($$UPDATE public.gate_passes SET decision_reason='self approved' WHERE id='11111111-1111-1111-1111-11111111da01'$$, 'linked student cannot write decision_reason');
SELECT pg_temp.assert_throws($$UPDATE public.gate_passes SET qr_expires_at=now() + interval '30 days' WHERE id='11111111-1111-1111-1111-11111111da01'$$, 'linked student cannot extend the QR expiry');
SELECT pg_temp.assert_throws($$UPDATE public.gate_passes SET status='APPROVED' WHERE id='11111111-1111-1111-1111-11111111da05'$$, 'linked student cannot approve their own pass');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.gate_passes SET status='CANCELLED' WHERE id='11111111-1111-1111-1111-11111111da05'$sql$), 1, 'linked student can cancel their own pass');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE id='11111111-1111-1111-1111-11111111da01' AND status='APPROVED' AND qr_token_hash=repeat('b',64) AND decision_reason IS NULL), 1, 'QR re-issued, nothing else changed');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE id='11111111-1111-1111-1111-11111111da05' AND status='CANCELLED'), 1, 'pass cancelled');
ROLLBACK;

-- =============================================================================
-- SECTION — complaint-media storage owner scope
--   (20261205100000_complaint_media_owner_scope.sql)
-- Paths are {tenant_id}/{property_id}/{complaint_id}/{file}. Student read/upload
-- must now also require folder 3 to be a live complaint the caller owns, whose
-- tenant/property match folders 1/2. Staff read ("complaint-media staff read":
-- HOSTEL_ADMIN of the tenant, or a warden of the property) is unchanged.
-- Fixtures (seeded):
--   ca01 = Student 01's complaint, property A1 ; ca02 = Student 02's, property A1
-- Fixtures (created here, rolled back with each transaction):
--   cb01 = a Tenant B complaint for Student B01, property B1
-- Probe objects (inserted as the table owner, before assuming a role):
--   A1/ca01/own.jpg            Student 01's own media
--   A1/ca02/peer.jpg           Student 02's media, same property (the bug)
--   B/B1/cb01/tenant-b.jpg     Tenant B media
--   B/B1/ca01/spoofed.jpg      Student 01's complaint id under Tenant B folders
--   A2/ca01/wrong-property.jpg Student 01's complaint id under the wrong property
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.complaint_media_fixtures() RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.complaints (id, tenant_id, property_id, student_id, category_id, complaint_number, title, description, status, sla_due_at)
  SELECT '22222222-2222-2222-2222-22222222cb01', s.tenant_id, s.property_id, s.id,
         (SELECT id FROM public.complaint_categories WHERE property_id = s.property_id ORDER BY display_order LIMIT 1),
         'C-RLS-MEDIA-B1', 'Tenant B tap leak', 'complaint-media RLS fixture', 'OPEN', now() + interval '1 day'
    FROM public.students s WHERE s.id = '22222222-2222-2222-2222-222222220001';
  -- No repo migration creates the 'complaint-media' bucket (it was created
  -- out-of-band on the remote), so a fresh local DB would fail the
  -- storage.objects bucket_id FK here. Create it idempotently; it rolls back
  -- with the surrounding transaction.
  INSERT INTO storage.buckets (id, name, public)
  VALUES ('complaint-media', 'complaint-media', false)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO storage.objects (bucket_id, name) VALUES
    ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg'),
    ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/peer.jpg'),
    ('complaint-media', '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/22222222-2222-2222-2222-22222222cb01/tenant-b.jpg'),
    ('complaint-media', '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/11111111-1111-1111-1111-11111111ca01/spoofed.jpg'),
    ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/11111111-1111-1111-1111-11111111ca01/wrong-property.jpg');
$$;

-- Preconditions: the seeded complaints are where this section assumes.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111ca01' AND student_id='11111111-1111-1111-1111-111111110001' AND property_id='11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL), 1, 'precondition: ca01 is Student 01''s live complaint in property A1');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111ca02' AND student_id='11111111-1111-1111-1111-111111110002' AND property_id='11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL), 1, 'precondition: ca02 is Student 02''s live complaint in the same property');
SELECT pg_temp.complaint_media_fixtures();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='22222222-2222-2222-2222-22222222cb01' AND tenant_id='22222222-2222-2222-2222-222222222222'), 1, 'precondition: Tenant B complaint fixture created');
ROLLBACK;

-- Student read: own complaint only.
BEGIN;
SELECT pg_temp.complaint_media_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 1, 'complaint-media: student sees own complaint media');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/%'), 0, 'complaint-media: student cannot see a peer''s complaint media in the same property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0, 'complaint-media: student cannot see another tenant''s media (incl. own complaint id under Tenant B folders)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/%'), 0, 'complaint-media: own complaint id under the wrong property folder is not readable');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02 (same property)
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/%'), 1, 'complaint-media: peer sees their own complaint media');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 0, 'complaint-media: peer cannot see Student 01''s complaint media');
ROLLBACK;

-- Student read: a soft-deleted complaint's media is no longer readable by its owner.
BEGIN;
UPDATE public.complaints SET deleted_at = now() WHERE id = '11111111-1111-1111-1111-11111111ca01';
SELECT pg_temp.complaint_media_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 0, 'complaint-media: student cannot see media of own soft-deleted complaint');
ROLLBACK;

-- Student upload: only into a folder for a live complaint they own.
BEGIN;
SELECT pg_temp.complaint_media_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/upload-own.jpg')$sql$), 1, 'complaint-media: student can upload into own complaint folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/upload-peer.jpg')$sql$, '42501', 'complaint-media: student cannot upload into a peer''s complaint folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/77777777-0000-0000-0000-00000000c0de/upload-orphan.jpg')$sql$, '42501', 'complaint-media: student cannot upload into a folder that is not a complaint');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media', '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/22222222-2222-2222-2222-22222222cb01/upload-tenant-b.jpg')$sql$, '42501', 'complaint-media: student cannot upload into another tenant''s complaint folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media', '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/11111111-1111-1111-1111-11111111ca01/upload-spoof.jpg')$sql$, '42501', 'complaint-media: student cannot upload own complaint id under another tenant''s folders');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '%/upload-%'), 1, 'complaint-media: only the own-folder upload landed');
ROLLBACK;

-- Staff read: unchanged (admin = whole tenant; warden = their property).
BEGIN;
SELECT pg_temp.complaint_media_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name IN ('11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/peer.jpg')), 2, 'complaint-media: hostel admin sees every student''s complaint media in the property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0, 'complaint-media: hostel admin cannot see another tenant''s media');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden Block A, property A1
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name IN ('11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/peer.jpg')), 2, 'complaint-media: warden sees complaint media in their property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/%'), 0, 'complaint-media: warden cannot see media filed under another property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0, 'complaint-media: warden cannot see another tenant''s media');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B (proves the Tenant B probe exists)
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/22222222-2222-2222-2222-22222222cb01/%'), 1, 'complaint-media: Tenant B admin sees Tenant B complaint media');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0, 'complaint-media: Tenant B admin cannot see Tenant A media');
ROLLBACK;

-- =============================================================================
-- Parent portal access gate (20261206100000_parent_portal_access_enforced.sql)
-- Parent 01 (profile ..040, guardian d001) is linked to Student 01 with every view
-- flag on. Turning the link's portal_access_enabled off must hide the child's
-- students row, complaints, gate events, payments and attendance; with it on
-- (seed default) the parent reads them as before.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.parent_portal_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.gate_events (tenant_id, property_id, block_id, student_id, direction, recorded_by, idempotency_key)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
          '11111111-1111-1111-1111-111111110001','OUT','00000000-0000-0000-0000-000000000011','rls-test-parent-portal-ge-1');
END $$;

-- Portal access ON (seed default): linked parent reads the child as before.
BEGIN;
SELECT pg_temp.parent_portal_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001'), 1, 'portal on: parent reads child students row');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'portal on: parent reads child complaints');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.gate_events WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'portal on: parent reads child gate events');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.payments WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'portal on: parent reads child payments');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.attendance WHERE student_id='11111111-1111-1111-1111-111111110001'), 1, 'portal on: parent reads child attendance');
ROLLBACK;

-- Portal access OFF: link still exists (unlinked_at IS NULL, flags on) but every read is denied.
BEGIN;
SELECT pg_temp.parent_portal_fixtures();
UPDATE public.student_guardians SET portal_access_enabled = false
 WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child students row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child complaints');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child gate events');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child payments');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.attendance WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child attendance');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'portal off: parent cannot read child gate passes');
-- The link row itself stays visible to the parent (student_guardians_select_scoped is unchanged).
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001'), 1, 'portal off: parent still sees own link row');
ROLLBACK;

-- Account-level portal access OFF (guardians.portal_access_enabled): the link stays on,
-- but switching the guardian account off must deny the same reads.
BEGIN;
SELECT pg_temp.parent_portal_fixtures();
UPDATE public.guardians SET portal_access_enabled = false
 WHERE id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001'), 0, 'account off: parent cannot read child students row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'account off: parent cannot read child complaints');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'account off: parent cannot read child gate events');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'account off: parent cannot read child payments');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.attendance WHERE student_id='11111111-1111-1111-1111-111111110001'), 0, 'account off: parent cannot read child attendance');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_parent_linked_children()), 0, 'account off: child list is empty');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 security migrations (B20, B13, B21)
--   20261208090100_refund_payment_ownership_guard.sql  (B20 / S1)
--   20261208090200_notices_audience_rls.sql             (B13 / S2)
--   20261208091500_approve_refund_reason_required.sql   (B21)
-- Seed handles used: payment af01 = Student 01 (A1, CAPTURED), af02 = Student 02 (A1, CAPTURED),
-- allocation ..00a1 = Student 01, ..00a2 = Student 02, refund cf01 = PENDING_APPROVAL by accountant_A.
-- Fixture rows are inserted as the superuser inside each transaction and rolled back.
-- =============================================================================

-- The statement must fail with this exact HINT (machine code, contract §0.3).
CREATE OR REPLACE FUNCTION pg_temp.assert_hint(_sql text, _hint text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint = _hint THEN
      RAISE NOTICE 'OK  [%] rejected with % (%)', _label, v_hint, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, got % / % (%)', _label, _hint, v_hint, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, statement succeeded', _label, _hint;
END $$;

-- ---------- B20: refund ownership guard -------------------------------------
-- Student 01 raises a refund request against OWN payment af01 -> allowed (seeded refund cf01 leaves
-- 9,15,000 paise refundable).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '11111111-1111-1111-1111-11111111af01','', 1000, 'Overcharged for mess', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000020', NULL, false)
$sql$), 1, 'B20: student refund request on own payment is allowed');

-- Same tenant, peer's payment (af02 = Student 02) under the caller's own student_id: RLS alone would
-- pass (can_student_edit_finance(own student)), the ownership trigger must reject it.
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Not my payment', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000020', NULL, false)
$sql$, 'REFUND_PAYMENT_MISMATCH', 'B20: student cannot refund a peer''s payment (same tenant)');
ROLLBACK;

-- Cross-tenant: Student 01 names a Tenant B payment under their own Tenant A ids.
BEGIN;
INSERT INTO public.payments (id, tenant_id, property_id, student_id, mode, amount_paise, status)
VALUES ('22222222-2222-2222-2222-22222222bf01','22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001',
        '22222222-2222-2222-2222-222222220001','UPI', 500000, 'CAPTURED');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (Tenant A)
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id, requires_deposit_clearance)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '22222222-2222-2222-2222-22222222bf01','', 1000, 'Cross tenant', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000020', NULL, false)
$sql$, 'REFUND_PAYMENT_MISMATCH', 'B20: student cannot refund a Tenant B payment (cross-tenant)');
-- Tenant A accountant cannot either, even copying the payment's own Tenant B ids (RLS: 42501).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_sqlstate($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001','22222222-2222-2222-2222-222222220001',
          '22222222-2222-2222-2222-22222222bf01','', 1000, 'Cross tenant staff', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013')
$sql$, '42501', 'B20: Tenant A accountant cannot insert a Tenant B refund');
ROLLBACK;

-- Staff path (mirrors initiateRefund: ids copied from the payment) still works; a mismatched
-- student_id or allocation is rejected; an omitted property_id is derived from the payment.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Staff refund, matching ids', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013')
$sql$), 1, 'B20: staff refund with ids matching the payment is allowed');
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Staff refund, wrong student', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013')
$sql$, 'REFUND_PAYMENT_MISMATCH', 'B20: staff refund with a mismatched student_id is rejected');
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','11111111-1111-1111-1111-111111110002',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Staff refund, wrong property', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013')
$sql$, 'REFUND_PAYMENT_MISMATCH', 'B20: staff refund with a mismatched property_id is rejected');
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by, allocation_id)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Staff refund, peer allocation', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-1111111100a1')
$sql$, 'REFUND_ALLOCATION_MISMATCH', 'B20: staff refund pointing at another student''s allocation is rejected');
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
          '11111111-1111-1111-1111-1111111100ff','', 1000, 'Unknown payment', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000013')
$sql$, 'REFUND_PAYMENT_NOT_FOUND', 'B20: refund for an unknown payment is rejected');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  INSERT INTO public.refunds (id, tenant_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
  VALUES ('11111111-1111-1111-1111-1111111b2001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110002',
          '11111111-1111-1111-1111-11111111af02','', 1000, 'Staff refund, property omitted', 'ORIGINAL_METHOD', 'DRAFT',
          '00000000-0000-0000-0000-000000000013')
$sql$), 1, 'B20: omitted property_id is derived from the payment');
-- Re-pointing an existing DRAFT at another student is rejected on UPDATE too.
SELECT pg_temp.assert_hint($sql$
  UPDATE public.refunds SET student_id = '11111111-1111-1111-1111-111111110001'
   WHERE id = '11111111-1111-1111-1111-1111111b2001'
$sql$, 'REFUND_PAYMENT_MISMATCH', 'B20: UPDATE re-pointing a refund at another student is rejected');
RESET ROLE;
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.refunds WHERE id='11111111-1111-1111-1111-1111111b2001' AND property_id='11111111-1111-1111-1111-11111111a001'),
  1, 'B20: derived property_id equals the payment''s property');
ROLLBACK;

-- ---------- B21: fn_approve_refund requires a reason -------------------------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A (not the initiator of cf01)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED',NULL)$sql$,
  'REFUND_REASON_REQUIRED', 'B21: approve with NULL reason is rejected');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED')$sql$,
  'REFUND_REASON_REQUIRED', 'B21: approve with the reason omitted (DEFAULT NULL) is rejected');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','REJECTED','  a  ')$sql$,
  'REFUND_REASON_REQUIRED', 'B21: reject with a reason under 3 chars after trim is rejected');
SELECT pg_temp.assert_hint(
  format($sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','REJECTED',%L)$sql$, repeat('x', 501)),
  'REFUND_REASON_TOO_LONG', 'B21: reason over 500 chars is rejected');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.refunds WHERE id='11111111-1111-1111-1111-11111111cf01' AND status='PENDING_APPROVAL'),
  1, 'B21: rejected decisions left the refund pending');
-- With a reason the decision goes through and the reason is stored trimmed.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','  Second-signer approval  ')
    WHERE status='APPROVED' AND decision_reason='Second-signer approval'),
  1, 'B21: approve with a reason succeeds and stores it trimmed');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A: initiator of cf01, not HOSTEL_ADMIN
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Trying to approve')$sql$,
  'REFUND_FORBIDDEN', 'B21: non-admin cannot decide a refund');
RESET ROLE;
-- A HOSTEL_ADMIN-initiated refund cannot be approved by the same admin (maker-checker).
INSERT INTO public.refunds (id, tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status, initiated_by)
VALUES ('11111111-1111-1111-1111-1111111b2102','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-11111111af02','', 1000, 'Admin-initiated refund',
        'ORIGINAL_METHOD','PENDING_APPROVAL','00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A = initiator
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-1111111b2102','APPROVED','Approving my own')$sql$,
  'REFUND_SELF_APPROVAL', 'B21: initiator cannot self-approve');
ROLLBACK;

-- ---------- B13: notices audience isolation -----------------------------------
-- Seeded A1 notices: 8c01 PUBLISHED/ALL, 8c05 PUBLISHED/STUDENTS, 8c04 DRAFT/ALL.
-- Seeded A2 notices: 8c02 PUBLISHED/STUDENTS, 8c03 PUBLISHED/ALL.
-- Fixtures (A1, PUBLISHED): b131 PARENTS, b132 WARDENS, b133 ACCOUNTANTS,
-- b134 CUSTOM -> Student 01 only, b135 CUSTOM -> Student 02 only.
CREATE OR REPLACE FUNCTION pg_temp.notice_audience_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.notices (id, tenant_id, property_id, title, body, status, audience_type, published_at)
  VALUES
    ('11111111-1111-1111-1111-1111111b1301','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Parents meet','PTM on Sunday','PUBLISHED','PARENTS', now()),
    ('11111111-1111-1111-1111-1111111b1302','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Warden roster','Night duty','PUBLISHED','WARDENS', now()),
    ('11111111-1111-1111-1111-1111111b1303','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Ledger close','Month end','PUBLISHED','ACCOUNTANTS', now()),
    ('11111111-1111-1111-1111-1111111b1304','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Room 1 only','Custom 01','PUBLISHED','CUSTOM', now()),
    ('11111111-1111-1111-1111-1111111b1305','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','Room 2 only','Custom 02','PUBLISHED','CUSTOM', now());
  INSERT INTO public.notice_recipients (notice_id, student_id, tenant_id, property_id)
  VALUES
    ('11111111-1111-1111-1111-1111111b1304','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001'),
    ('11111111-1111-1111-1111-1111111b1305','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001');
END $$;

-- Student 01 (A1): ALL + STUDENTS in own property + own CUSTOM; nothing else.
BEGIN;
SELECT pg_temp.notice_audience_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c01'), 1, 'B13: student sees ALL in own property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c05'), 1, 'B13: student sees STUDENTS in own property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1304'), 1, 'B13: student sees CUSTOM notice they are a recipient of');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1305'), 0, 'B13: student does not see CUSTOM notice without a recipient row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1301'), 0, 'B13: student does not see PARENTS notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1302'), 0, 'B13: student does not see WARDENS notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1303'), 0, 'B13: student does not see ACCOUNTANTS notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c04'), 0, 'B13: student does not see DRAFT notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE property_id='11111111-1111-1111-1111-11111111a002'), 0, 'B13: student does not see another property''s notices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 3, 'B13: student sees exactly ALL + STUDENTS + own CUSTOM');
ROLLBACK;

-- Student 02 (A1): the mirror relationship check for CUSTOM.
BEGIN;
SELECT pg_temp.notice_audience_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1305'), 1, 'B13: Student 02 sees own CUSTOM notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1304'), 0, 'B13: Student 02 does not see Student 01''s CUSTOM notice');
ROLLBACK;

-- Parent 01 (linked to Student 01 @ A1): ALL + PARENTS only. The tenant_memberships row is left in
-- place on purpose: it no longer grants anything.
BEGIN;
SELECT pg_temp.notice_audience_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-1111111b1301'), 1, 'B13: parent sees PARENTS notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c01'), 1, 'B13: parent sees ALL notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id='11111111-1111-1111-1111-111111118c05'), 0, 'B13: parent (with tenant membership) does not see STUDENTS notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN ('11111111-1111-1111-1111-1111111b1302','11111111-1111-1111-1111-1111111b1303')), 0, 'B13: parent does not see WARDENS / ACCOUNTANTS notices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN ('11111111-1111-1111-1111-1111111b1304','11111111-1111-1111-1111-1111111b1305')), 0, 'B13: parent does not see CUSTOM notices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE property_id='11111111-1111-1111-1111-11111111a002'), 0, 'B13: parent does not see another property''s notices');
ROLLBACK;

-- Staff keep tenant-wide reads of every published audience (D9), including a Warden with an
-- empty permission bag (who fails can_manage_notices); a revoked Warden loses them.
BEGIN;
SELECT pg_temp.notice_audience_fixtures();
UPDATE public.role_assignments SET permissions = '{}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000012';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, permissions = {}
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN (
  '11111111-1111-1111-1111-111111118c01','11111111-1111-1111-1111-111111118c02','11111111-1111-1111-1111-111111118c03',
  '11111111-1111-1111-1111-111111118c05','11111111-1111-1111-1111-1111111b1301','11111111-1111-1111-1111-1111111b1302',
  '11111111-1111-1111-1111-1111111b1303','11111111-1111-1111-1111-1111111b1304','11111111-1111-1111-1111-1111111b1305')),
  9, 'B13: warden with empty permission bag sees every published audience in the tenant');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN (
  '11111111-1111-1111-1111-111111118c01','11111111-1111-1111-1111-111111118c02','11111111-1111-1111-1111-111111118c03',
  '11111111-1111-1111-1111-111111118c05','11111111-1111-1111-1111-1111111b1301','11111111-1111-1111-1111-1111111b1302',
  '11111111-1111-1111-1111-1111111b1303','11111111-1111-1111-1111-1111111b1304','11111111-1111-1111-1111-1111111b1305')),
  9, 'B13: accountant sees every published audience in the tenant');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 10, 'B13: hostel admin sees every notice in the tenant (incl. draft)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden_A_blockB, revoked
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'B13: revoked warden sees no notices');
ROLLBACK;

-- Cross-tenant: Tenant B student and admin see none of Tenant A's notices.
BEGIN;
SELECT pg_temp.notice_audience_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000101'); -- Student B01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'B13: Tenant B student sees no Tenant A notices');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'B13: Tenant B admin sees no Tenant A notices');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 gate backend (B1, B2, B3)
--   20261208090300_gate_kyc_notification_triggers.sql  (B1)
--   20261208090400_fn_decide_gate_pass.sql              (B2)
--   20261208090500_fn_scan_gate_pass.sql                (B3)
-- Seed handles: pass da01 = Student 01 PENDING_WARDEN (block A), da03 = Student 03 APPROVED (block A),
-- da04 = Student 04 COMPLETED (no QR). Warden ..011 = block A, ..012 = block B (both property A1,
-- default empty permission bag). Parent 01 (..040, guardian d001) is linked to Student 01 with
-- can_view_gate_events; Parent 03 (..042) is linked to Student 03 WITHOUT can_view_gate_events.
-- Notifications are counted as the superuser (RESET ROLE): the notifications policies are recipient-only.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.assert_hint(_sql text, _hint text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint = _hint THEN
      RAISE NOTICE 'OK  [%] rejected with % (%)', _label, v_hint, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, got % / % (%)', _label, _hint, v_hint, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, statement succeeded', _label, _hint;
END $$;

-- Issue a QR on a pass as the superuser: token 'rls-gate-token-<suffix>', expiry tomorrow.
CREATE OR REPLACE FUNCTION pg_temp.issue_test_qr(_pass uuid, _suffix text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.gate_passes
     SET qr_token_hash = encode(extensions.digest('rls-gate-token-' || _suffix, 'sha256'), 'hex'),
         qr_expires_at = now() + interval '1 day'
   WHERE id = _pass;
END $$;

-- ---------- B2: fn_decide_gate_pass -------------------------------------------
-- Warden of the pass's block approves; retry is idempotent; B1.1 notifies student + linked parent.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)
    WHERE status='APPROVED' AND warden_approved_by='00000000-0000-0000-0000-000000000011'),
  1, 'B2: warden of the block approves a pending pass');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)
    WHERE status='APPROVED'),
  1, 'B2: approving again returns the same row (idempotent retry)');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','REJECTED','Changed my mind')$sql$,
  'GATE_PASS_NOT_PENDING', 'B2: a decided pass cannot be decided the other way');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_approvals
  WHERE gate_pass_id='11111111-1111-1111-1111-11111111da01' AND approver_type='WARDEN'
    AND approver_user_id='00000000-0000-0000-0000-000000000011' AND decision='APPROVED'), 1,
  'B2: exactly one approval row (retry wrote none)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000020' AND event_type='GATE_PASS_APPROVED'
    AND payload->>'gate_pass_id'='11111111-1111-1111-1111-11111111da01' AND payload->>'audience'='STUDENT'), 1,
  'B1.1: student told once about the approval');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000040' AND event_type='GATE_PASS_APPROVED'
    AND payload->>'student_id'='11111111-1111-1111-1111-111111110001' AND payload->>'audience'='PARENT'), 1,
  'B1.1: linked parent with gate visibility told once about the approval');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='GATE_PASS_APPROVED' AND payload->>'gate_pass_id'='11111111-1111-1111-1111-11111111da01'
    AND recipient_user_id NOT IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000040')), 0,
  'B1.1: nobody else told');
ROLLBACK;

-- Admin rejects: reason required, stored trimmed, approver type HOSTEL_ADMIN.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','REJECTED','   ')$sql$,
  'GATE_REASON_REQUIRED', 'B2: reject without a reason is refused');
SELECT pg_temp.assert_hint(
  format($sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','REJECTED',%L)$sql$, repeat('x', 301)),
  'GATE_REASON_TOO_LONG', 'B2: reason over 300 chars is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','MAYBE',NULL)$sql$,
  'GATE_DECISION_INVALID', 'B2: unknown decision is refused');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','REJECTED','  Exams this week  ')
    WHERE status='REJECTED' AND decision_reason='Exams this week'),
  1, 'B2: admin rejects with a reason, stored trimmed');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_approvals
  WHERE gate_pass_id='11111111-1111-1111-1111-11111111da01' AND approver_type='HOSTEL_ADMIN' AND decision='REJECTED'
    AND reason='Exams this week'), 1, 'B2: admin approval row carries the server-side approver type');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000020' AND event_type='GATE_PASS_REJECTED'
    AND payload->>'decision_reason'='Exams this week'), 1, 'B1.1: student told about the rejection with the reason');
ROLLBACK;

-- Denied callers.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden block B
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_FORBIDDEN', 'B2: warden of another block cannot decide');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (owner of da01)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_FORBIDDEN', 'B2: a student cannot decide their own pass');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02 (not the owner)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_PASS_NOT_FOUND', 'B2: another student does not even see the pass');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_PASS_NOT_FOUND', 'B2: cross-tenant admin gets not found');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'B2: anon has no EXECUTE');
RESET ROLE;
UPDATE public.role_assignments SET permissions = '{"gate_passes_edit": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A, gate_passes_edit:false
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_FORBIDDEN', 'B2: warden with gate_passes_edit:false cannot decide');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id='11111111-1111-1111-1111-11111111da01' AND status='PENDING_WARDEN'), 1, 'B2: denied callers changed nothing');
ROLLBACK;

-- ---------- B1.1: guardian relationship gating on decisions ------------------
BEGIN;
UPDATE public.student_guardians SET portal_access_enabled = false
 WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000040' AND event_type='GATE_PASS_APPROVED'), 0,
  'B1.1: link portal_access_enabled=false -> parent not told');
ROLLBACK;

BEGIN;
UPDATE public.student_guardians SET unlinked_at = now()
 WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001';
UPDATE public.gate_passes SET status='APPROVED' WHERE id='11111111-1111-1111-1111-11111111da01'; -- direct write still notifies
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000040' AND event_type='GATE_PASS_APPROVED'), 0,
  'B1.1: unlinked guardian -> parent not told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000020' AND event_type='GATE_PASS_APPROVED'), 1,
  'B1.1: a direct status update (not via the RPC) still notifies the student');
ROLLBACK;

-- ---------- B3: fn_scan_gate_pass ---------------------------------------------
-- OUT then replay then IN late; parent of Student 03 lacks can_view_gate_events -> no GATE_EVENT row.
BEGIN;
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da03', '0003');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0001') AS r) x
    WHERE r->>'status'='ACTIVE' AND (r->>'replayed')::boolean = false AND r->>'direction'='OUT'),
  1, 'B3: warden of the block checks the student out');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0001') AS r) x
    WHERE (r->>'replayed')::boolean = true
      AND (r->>'gate_event_id')::uuid = (SELECT id FROM public.gate_events WHERE idempotency_key='mscan:rls-scan-key-0001')),
  1, 'B3: replay with the same key returns the same event, replayed=true');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events WHERE gate_pass_id='11111111-1111-1111-1111-11111111da03'), 1,
  'B3: replay inserted no second event');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','IN','rls-scan-key-0001')$sql$,
  'IDEMPOTENCY_KEY_REUSED', 'B3: same key for another direction is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0002')$sql$,
  'GATE_PASS_ALREADY_OUT', 'B3: second OUT on an ACTIVE pass is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','wrong-token-0003','IN','rls-scan-key-0003')$sql$,
  'GATE_PASS_TOKEN_INVALID', 'B3: wrong token is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','IN','short')$sql$,
  'IDEMPOTENCY_KEY_INVALID', 'B3: idempotency key under 8 chars is refused');
-- Past the expected return and the QR expiry: IN is still allowed (expiry is OUT-only) and is late.
RESET ROLE;
UPDATE public.gate_passes SET expected_in_at = now() - interval '1 minute', qr_expires_at = now() - interval '1 minute'
 WHERE id='11111111-1111-1111-1111-11111111da03';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','IN','rls-scan-key-0004') AS r) x
    WHERE r->>'status'='COMPLETED' AND (r->>'is_late')::boolean = true),
  1, 'B3: IN after expiry is allowed and marked late');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='LATE_ENTRY' AND recipient_user_id='00000000-0000-0000-0000-000000000011'
    AND payload->>'student_id'='11111111-1111-1111-1111-111111110003' AND payload->>'audience'='WARDEN'), 1,
  'B1.2: block A warden told about the late return');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='LATE_ENTRY' AND recipient_user_id='00000000-0000-0000-0000-000000000012'), 0,
  'B1.2: block B warden not told about a block A late return');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='LATE_ENTRY' AND tenant_id='22222222-2222-2222-2222-222222222222'), 0,
  'B1.2: no other tenant''s staff told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='GATE_EVENT' AND payload->>'student_id'='11111111-1111-1111-1111-111111110003'), 0,
  'B1.2: guardian without can_view_gate_events gets no GATE_EVENT');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type IN ('GATE_EVENT','LATE_ENTRY') AND recipient_user_id='00000000-0000-0000-0000-000000000022'), 0,
  'B1.2: the student is not told about their own scan');
ROLLBACK;

-- OUT after expiry is refused; a pass with no QR is refused.
BEGIN;
UPDATE public.gate_passes
   SET status='APPROVED', warden_approved_by='00000000-0000-0000-0000-000000000011', warden_approved_at=now(),
       qr_token_hash = encode(extensions.digest('rls-gate-token-0001', 'sha256'), 'hex'),
       qr_expires_at = now() - interval '1 minute'
 WHERE id='11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da01','rls-gate-token-0001','OUT','rls-scan-key-0101')$sql$,
  'GATE_PASS_QR_EXPIRED', 'B3: OUT after QR expiry is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da04','rls-gate-token-0004','IN','rls-scan-key-0102')$sql$,
  'GATE_PASS_NO_QR', 'B3: a pass without a QR is refused');
ROLLBACK;

-- Linked parent of Student 01 gets GATE_EVENT on OUT; with account portal access off, nothing.
BEGIN;
UPDATE public.gate_passes SET status='APPROVED', warden_approved_by='00000000-0000-0000-0000-000000000011', warden_approved_at=now()
 WHERE id='11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da01', '0001');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da01','rls-gate-token-0001','OUT','rls-scan-key-0201');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000040' AND event_type='GATE_EVENT'
    AND payload->>'audience'='PARENT' AND payload->>'direction'='OUT'
    AND payload->>'student_id'='11111111-1111-1111-1111-111111110001'
    AND payload->>'gate_pass_id'='11111111-1111-1111-1111-11111111da01'), 1,
  'B1.2: linked parent told the child left');
ROLLBACK;

BEGIN;
UPDATE public.guardians SET portal_access_enabled = false WHERE id='11111111-1111-1111-1111-11111111d001';
UPDATE public.gate_passes SET status='APPROVED', warden_approved_by='00000000-0000-0000-0000-000000000011', warden_approved_at=now()
 WHERE id='11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da01', '0001');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da01','rls-gate-token-0001','OUT','rls-scan-key-0301');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000040' AND event_type='GATE_EVENT'), 0,
  'B1.2: guardian account portal off -> parent not told');
ROLLBACK;

-- Denied scanners.
BEGIN;
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da03', '0003');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden block B
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0401')$sql$,
  'GATE_FORBIDDEN', 'B3: warden of another block cannot scan');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03 (owner of da03)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0402')$sql$,
  'GATE_FORBIDDEN', 'B3: a student cannot scan their own pass');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0403')$sql$,
  'GATE_PASS_NOT_FOUND', 'B3: cross-tenant admin gets not found');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A (no gate permissions)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0404')$sql$,
  'GATE_PASS_NOT_FOUND', 'B3: accountant does not see the pass');
RESET ROLE;
UPDATE public.role_assignments SET permissions = '{"gate_events": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A, gate_events:false
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-0405')$sql$,
  'GATE_FORBIDDEN', 'B3: warden with gate_events:false cannot scan');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events WHERE gate_pass_id='11111111-1111-1111-1111-11111111da03'), 0,
  'B3: denied scans recorded nothing');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes WHERE id='11111111-1111-1111-1111-11111111da03' AND status='APPROVED'), 1,
  'B3: denied scans left the pass APPROVED');
ROLLBACK;

-- ---------- B1.3: visitor at the gate -> host student --------------------------
BEGIN;
INSERT INTO public.visitors (id, tenant_id, property_id, host_student_id, name, phone, purpose, status)
VALUES ('11111111-1111-1111-1111-1111111b1a01','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001','Uncle Raj','+911000009999','Family visit','APPROVED');
INSERT INTO public.gate_events (tenant_id, property_id, visitor_id, direction, method, recorded_by, idempotency_key)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111111b1a01',
        'IN','MANUAL','00000000-0000-0000-0000-000000000011','rls-test-visitor-in-1');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id='00000000-0000-0000-0000-000000000020' AND event_type='VISITOR_GATE'
    AND payload->>'audience'='STUDENT' AND payload->>'visitor_id'='11111111-1111-1111-1111-1111111b1a01'
    AND payload->>'title' = 'Your visitor Uncle Raj has arrived'), 1, 'B1.3: host student told the visitor arrived');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='VISITOR_GATE' AND payload->>'visitor_id'='11111111-1111-1111-1111-1111111b1a01'), 1,
  'B1.3: only the host student is told');
ROLLBACK;

-- ---------- B1.4: KYC submitted -> admins + property-wide wardens ---------------
BEGIN;
-- Warden ..011 becomes property-wide (block_id NULL) so warden_can_write_scope(.., NULL) passes for them;
-- Warden ..012 stays block-scoped and cannot review KYC.
UPDATE public.role_assignments SET block_id = NULL
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path,
                              original_filename, mime_type, size_bytes, status, verification_status, created_by)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001',
        'COLLEGE_ID','kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/COLLEGE_ID/rls-b14-1.pdf',
        'rls-b14-1.pdf','application/pdf',100,'AVAILABLE','PENDING','00000000-0000-0000-0000-000000000020'),
       ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001',
        'PHOTO','kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/rls-b14-2.png',
        'rls-b14-2.png','image/png',100,'AVAILABLE','PENDING','00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='KYC_SUBMITTED' AND payload->>'audience'='ADMIN'
    AND recipient_user_id IN ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000014')), 2,
  'B1.4: each tenant admin told once for a batch upload');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='KYC_SUBMITTED' AND payload->>'audience'='WARDEN' AND recipient_user_id='00000000-0000-0000-0000-000000000011'), 1,
  'B1.4: property-wide warden told once');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE event_type='KYC_SUBMITTED' AND recipient_user_id IN ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000013',
                                                             '00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000100')), 0,
  'B1.4: block-scoped warden, accountant, the uploader and other tenants are not told');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 post-login linking + invite activation (B5, S4)
--   20261208090600_post_login_link_and_activate_invites.sql (B5),
--   20261208090050_s4_activate_invites_lockdown.sql (S4)
-- Fixture users (inserted inside each transaction, rolled back):
--   ..05a1 phone 919876500001 NOT confirmed; ..05a2 phone 919876500002 confirmed (a parent);
--   ..05a3 phone 919876500003 confirmed (a student).
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.post_login_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000005a1','b5.unconfirmed@hostylia.test','919876500001',NULL,'{}'),
    ('00000000-0000-0000-0000-0000000005a2','b5.parent@hostylia.test','919876500002',now(),'{}'),
    ('00000000-0000-0000-0000-0000000005a3','b5.student@hostylia.test','919876500003',now(),'{}');
  INSERT INTO public.guardians (id, tenant_id, full_name, phone) VALUES
    ('11111111-1111-1111-1111-11111111d5a1','11111111-1111-1111-1111-111111111111','B5 Unconfirmed','9876500001'),
    ('11111111-1111-1111-1111-11111111d5a2','11111111-1111-1111-1111-111111111111','B5 Parent A','+91 98765 00002'),
    ('22222222-2222-2222-2222-22222222d5a2','22222222-2222-2222-2222-222222222222','B5 Parent B','09876500002');
  INSERT INTO public.students (id, tenant_id, property_id, admission_number, full_name, phone, status) VALUES
    -- Shares the parent's number (data-entry overlap): must NOT be claimed by the parent's login.
    ('11111111-1111-1111-1111-1111111105a2','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'B5-0002','B5 Student (parent phone)','9876500002','ACTIVE'),
    ('11111111-1111-1111-1111-1111111105a3','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'B5-0003','B5 Student','+919876500003','ACTIVE');
END $$;

-- ---------- B5: fn_post_login_link --------------------------------------------
BEGIN;
SELECT pg_temp.post_login_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-0000000005a3');
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3')$sql$,
  '42501', 'B5: authenticated users cannot call fn_post_login_link (service_role only)');
RESET ROLE;
SELECT pg_temp.assume_service();
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a1');
  PERFORM pg_temp.assert_eq((r->>'guardians_linked')::bigint, 0, 'B5: unconfirmed phone links no guardian');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 0, 'B5: unconfirmed phone links no student');

  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a2');
  PERFORM pg_temp.assert_eq((r->>'guardians_linked')::bigint, 2,
    'B5: verified phone links matching guardians in every tenant, any stored format');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 0,
    'B5: a guardian login does not also claim a student row with the same number');
  PERFORM pg_temp.assert_eq((r->>'student_link_reason' = 'guardian_account')::int, 1, 'B5: reason guardian_account');

  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a2');
  PERFORM pg_temp.assert_eq((r->>'guardians_linked')::bigint, 0, 'B5: second call links nothing new (idempotent)');

  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 1, 'B5: verified phone links the single matching student');
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 0, 'B5: student link is idempotent');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians
  WHERE id='11111111-1111-1111-1111-11111111d5a1' AND profile_id IS NULL), 1,
  'B5: guardian with an unconfirmed login phone stays unlinked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians
  WHERE profile_id='00000000-0000-0000-0000-0000000005a2' AND portal_access_enabled), 2,
  'B5: both guardian rows linked with portal access');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE id='11111111-1111-1111-1111-1111111105a2' AND profile_id IS NULL), 1,
  'B5: overlapping student row left unlinked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE id='11111111-1111-1111-1111-1111111105a3' AND profile_id='00000000-0000-0000-0000-0000000005a3'), 1,
  'B5: student row linked to the verified account');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenant_memberships
  WHERE user_id='00000000-0000-0000-0000-0000000005a3' AND tenant_id='11111111-1111-1111-1111-111111111111'
    AND status='ACTIVE'), 1, 'B5: linked student gets an ACTIVE membership');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id='00000000-0000-0000-0000-0000000005a3' AND tenant_id='11111111-1111-1111-1111-111111111111'
    AND role='STUDENT' AND is_active AND revoked_at IS NULL), 1, 'B5: exactly one STUDENT role');
-- The guard bypass is for "no end user" only: a parent still cannot repoint their own guardian row.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.guardians SET portal_access_enabled = NOT portal_access_enabled
        WHERE id='11111111-1111-1111-1111-11111111d001'$sql$,
  'B5: guardian self-update of a staff-controlled column is still rejected by the guard');
ROLLBACK;

-- Ambiguous phone (two unlinked students) -> nothing linked.
BEGIN;
SELECT pg_temp.post_login_fixtures();
INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, phone, status)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','B5-0004','B5 Sibling','9876500003','ACTIVE');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(
  (public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3')->>'students_linked')::bigint, 0,
  'B5: ambiguous student phone links nothing');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE profile_id='00000000-0000-0000-0000-0000000005a3'), 0, 'B5: no student row claimed on ambiguity');
ROLLBACK;

-- ---------- Phone login reaches the linked account (20270102090000) -----------
BEGIN;
-- ..05b1: email-only login of a student whose record carries the number; ..05b2: empty OTP login with it.
INSERT INTO auth.users (id, email, email_confirmed_at, phone, phone_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000005b1','pl.student@hostylia.test',now(),NULL,NULL,'{}'),
  ('00000000-0000-0000-0000-0000000005b2',NULL,NULL,'919876500011',now(),'{}');
INSERT INTO public.students (id, tenant_id, property_id, admission_number, full_name, phone, status, profile_id) VALUES
  ('11111111-1111-1111-1111-1111111105b1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   'PL-0001','PL Student','+919876500011','ACTIVE','00000000-0000-0000-0000-0000000005b1');
SELECT pg_temp.assume('00000000-0000-0000-0000-0000000005b1');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_prepare_phone_login('9876500011')$sql$, '42501',
  'phone login: authenticated users cannot call fn_prepare_phone_login');
RESET ROLE;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((public.fn_prepare_phone_login('9876500011')->>'status' = 'attached')::int, 1,
  'phone login: number attached to the login that owns the record');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM auth.users WHERE id='00000000-0000-0000-0000-0000000005b1'
  AND phone='919876500011' AND phone_confirmed_at IS NULL), 1, 'phone login: number stays unconfirmed until the OTP');
SELECT pg_temp.assert_eq((SELECT count(*) FROM auth.users WHERE id='00000000-0000-0000-0000-0000000005b2'
  AND phone IS NULL), 1, 'phone login: the empty login gave the number up');
ROLLBACK;

-- A number that is also on a parent record is never put on the student's login.
BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000005b1','pl.student@hostylia.test',now(),'{}');
INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, phone, status, profile_id) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   'PL-0001','PL Student','+919876500011','ACTIVE','00000000-0000-0000-0000-0000000005b1');
INSERT INTO public.guardians (tenant_id, full_name, phone)
VALUES ('11111111-1111-1111-1111-111111111111','PL Parent','9876500011');
UPDATE public.profiles SET phone='9876500011' WHERE id='00000000-0000-0000-0000-0000000005b1';
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((public.fn_prepare_phone_login('9876500011')->>'status' = 'none')::int, 1,
  'phone login: a parent number is not attached to a student login, not even through the profile');
ROLLBACK;

-- ---------- S4: self-update policies gone; fn_activate_my_invites -------------
BEGIN;
-- Student 01 (..020): pending ACCOUNTANT role in tenant A (membership ACTIVE) -> activated;
-- a revoked one -> stays; tenant B membership SUSPENDED with a pending role -> stays.
INSERT INTO public.role_assignments (tenant_id, user_id, role, is_active, revoked_at) VALUES
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000020','ACCOUNTANT',false,NULL),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000020','ACCOUNTANT',false,now()),
  ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000020','ACCOUNTANT',false,NULL);
INSERT INTO public.tenant_memberships (tenant_id, user_id, status)
VALUES ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000020','SUSPENDED');
-- Parent 02 (..041): INVITED membership in tenant B + pending role -> both activated.
INSERT INTO public.tenant_memberships (tenant_id, user_id, status)
VALUES ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000041','INVITED');
INSERT INTO public.role_assignments (tenant_id, user_id, role, is_active)
VALUES ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000041','ACCOUNTANT',false);

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET role='HOSTEL_ADMIN' WHERE user_id='00000000-0000-0000-0000-000000000020'$sql$),
  0, 'S4: a student cannot rewrite their own role_assignments.role');
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.tenant_memberships SET status='ACTIVE' WHERE user_id='00000000-0000-0000-0000-000000000020'$sql$),
  0, 'S4: a suspended member cannot reactivate their own membership');
SELECT pg_temp.assert_eq((public.fn_activate_my_invites()->>'roles_activated')::bigint, 1,
  'S4: only the pending, unrevoked role in an ACTIVE membership is activated');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041');
SELECT pg_temp.assert_eq((public.fn_activate_my_invites()->>'memberships_activated')::bigint, 1,
  'S4: INVITED membership activated');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id='00000000-0000-0000-0000-000000000020' AND role='ACCOUNTANT' AND is_active), 1,
  'S4: revoked role and suspended-tenant role stay inactive');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenant_memberships
  WHERE user_id='00000000-0000-0000-0000-000000000020' AND tenant_id='22222222-2222-2222-2222-222222222222'
    AND status='SUSPENDED'), 1, 'S4: suspended membership untouched');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id='00000000-0000-0000-0000-000000000041' AND tenant_id='22222222-2222-2222-2222-222222222222'
    AND is_active), 1, 'S4: invited user''s pending role activated');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_activate_my_invites()$sql$, '42501',
  'S4: anon cannot call fn_activate_my_invites');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 RPCs: KYC register, failed-complaint discard, student / guardian edit,
-- admin complaint update (B9, B10, B11, B22)
--   20261208090700_fn_register_kyc_document.sql
--   20261208090800_fn_discard_own_failed_complaint.sql
--   20261208091200_update_student_guardian_details.sql
--   20261208091600_fn_admin_update_complaint.sql
-- Fixture rows (storage objects, complaints, extra users) are inserted as the superuser inside each
-- transaction and rolled back. Uses pg_temp.assert_hint from the B20/B13/B21 section above.
-- Extra users: ..0b11 = WARDEN of property A1 with no block; ..0b22 = HOSTEL_ADMIN of property A2
-- only; ..0b23 = WARDEN of property A2 with no block.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.b_rpc_users() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-000000000b11','b11.warden@hostylia.test','{}'),
    ('00000000-0000-0000-0000-000000000b22','b22.admin.a2@hostylia.test','{}'),
    ('00000000-0000-0000-0000-000000000b23','b22.warden.a2@hostylia.test','{}');
  INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, block_id, is_active) VALUES
    ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000b11','WARDEN','11111111-1111-1111-1111-11111111a001',NULL,true),
    ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000b22','HOSTEL_ADMIN','11111111-1111-1111-1111-11111111a002',NULL,true),
    ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000b23','WARDEN','11111111-1111-1111-1111-11111111a002',NULL,true);
END $$;

-- ---------- B9: fn_register_kyc_document ------------------------------------
BEGIN;
-- Student 01 has a seeded VERIFIED AADHAAR; add a REJECTED PHOTO and a REJECTED COLLEGE_ID.
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path,
                              original_filename, mime_type, size_bytes, status, verification_status) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','PHOTO','kyc-documents',
   '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/1-old.jpg',
   'old.jpg','image/jpeg',100,'AVAILABLE','REJECTED'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','STUDENT','11111111-1111-1111-1111-111111110001','COLLEGE_ID','kyc-documents',
   '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/COLLEGE_ID/1-old.pdf',
   'old.pdf','application/pdf',100,'AVAILABLE','REJECTED');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
  ('kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/2-new.jpg',
   '{"mimetype":"image/jpeg","size":1000}'),
  ('kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/3-again.jpg',
   '{"mimetype":"image/jpeg","size":1000}'),
  ('kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/OTHER/4-big.pdf',
   '{"mimetype":"application/pdf","size":6000000}'),
  ('kyc-documents','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110002/PHOTO/5-peer.jpg',
   '{"mimetype":"image/jpeg","size":1000}');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PHOTO',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/2-new.jpg',
    'new.jpg', 'image/jpeg', 1000);
  PERFORM pg_temp.assert_eq((r->>'superseded')::bigint, 1, 'B9: own upload registered, the REJECTED PHOTO is superseded');
  PERFORM pg_temp.assert_eq((r ? 'document_id')::int, 1, 'B9: returns the new document id');
END $$;
SELECT pg_temp.assert_sqlstate($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PHOTO',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/2-new.jpg',
    'new.jpg', 'image/jpeg', 1000)
$sql$, '23505', 'B9: retry with the same path is a 23505 (already registered)');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PHOTO',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/3-again.jpg',
    'again.jpg', 'image/jpeg', 1000)
$sql$, 'KYC_DOCUMENT_EXISTS', 'B9: a second PHOTO while one is PENDING is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110002', 'PHOTO',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110002/PHOTO/5-peer.jpg',
    'peer.jpg', 'image/jpeg', 1000)
$sql$, 'KYC_FORBIDDEN', 'B9: another student''s id is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PHOTO',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110002/PHOTO/5-peer.jpg',
    'peer.jpg', 'image/jpeg', 1000)
$sql$, 'KYC_PATH_INVALID', 'B9: a path outside the caller''s own folder is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'COLLEGE_ID',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/COLLEGE_ID/9-missing.pdf',
    'missing.pdf', 'application/pdf', 1000)
$sql$, 'KYC_FILE_NOT_UPLOADED', 'B9: an object that is not in storage is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PASSPORT',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/3-again.jpg',
    'again.jpg', 'image/jpeg', 1000)
$sql$, 'KYC_TYPE_INVALID', 'B9: unknown document type is refused');
SELECT pg_temp.assert_sqlstate($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'OTHER',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/OTHER/4-big.pdf',
    'big.pdf', 'application/pdf', 6000000)
$sql$, '23514', 'B9: fn_validate_kyc_document still rejects a file over 5 MB');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (block A)
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'COLLEGE_ID',
    '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/3-again.jpg',
    'again.jpg', 'image/jpeg', 1000)
$sql$, 'KYC_FORBIDDEN', 'B9: staff cannot register a document as the student');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$
  SELECT public.fn_register_kyc_document('11111111-1111-1111-1111-111111110001', 'PHOTO', 'x', 'x.jpg', 'image/jpeg', 1)
$sql$, '42501', 'B9: anon cannot call fn_register_kyc_document');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents
  WHERE owner_id='11111111-1111-1111-1111-111111110001' AND document_type='PHOTO' AND verification_status='REJECTED'
    AND deleted_at IS NOT NULL AND deleted_by='00000000-0000-0000-0000-000000000020'), 1,
  'B9: the REJECTED PHOTO is soft-deleted by the student');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents
  WHERE owner_id='11111111-1111-1111-1111-111111110001' AND document_type='COLLEGE_ID' AND verification_status='REJECTED'
    AND deleted_at IS NULL), 1, 'B9: superseding leaves the REJECTED COLLEGE_ID (other type) alone');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents
  WHERE owner_id='11111111-1111-1111-1111-111111110001' AND document_type='PHOTO' AND verification_status='PENDING'
    AND status='AVAILABLE' AND created_by='00000000-0000-0000-0000-000000000020' AND deleted_at IS NULL), 1,
  'B9: the new PHOTO is PENDING / AVAILABLE');
ROLLBACK;

-- ---------- B10: fn_discard_own_failed_complaint + complaint-media creator policies ----------
BEGIN;
-- ..cb01 student 01, fresh;  ..cb02 student 01, 11 minutes old;  ..cb03 raised by admin for student 01;
-- ..cb04 fresh with an attached photo;  ..cb05 fresh with a comment;  ..cb06 raised by Parent 01, fresh;
-- ..cb07 student 01, fresh (direct-update guard check).
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by, created_at)
SELECT v.id::uuid, '11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
       '11111111-1111-1111-1111-111111110001',
       (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
       v.num, 'B10 complaint', 'Photo upload failed', 'OPEN', now() + interval '1 day', v.by::uuid, now() - v.age::interval
  FROM (VALUES
    ('11111111-1111-1111-1111-11111111cb01','C-B10-0001','00000000-0000-0000-0000-000000000020','0 minutes'),
    ('11111111-1111-1111-1111-11111111cb02','C-B10-0002','00000000-0000-0000-0000-000000000020','11 minutes'),
    ('11111111-1111-1111-1111-11111111cb03','C-B10-0003','00000000-0000-0000-0000-000000000010','0 minutes'),
    ('11111111-1111-1111-1111-11111111cb04','C-B10-0004','00000000-0000-0000-0000-000000000020','0 minutes'),
    ('11111111-1111-1111-1111-11111111cb05','C-B10-0005','00000000-0000-0000-0000-000000000020','0 minutes'),
    ('11111111-1111-1111-1111-11111111cb06','C-B10-0006','00000000-0000-0000-0000-000000000040','0 minutes'),
    ('11111111-1111-1111-1111-11111111cb07','C-B10-0007','00000000-0000-0000-0000-000000000020','0 minutes')
  ) AS v(id, num, by, age);
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path,
                              original_filename, mime_type, size_bytes, status, verification_status, created_by) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cb04','PHOTO','complaint-media',
   '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb04/1-0-ok.jpg',
   'ok.jpg','image/jpeg',100,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000020');
INSERT INTO public.complaint_comments (tenant_id, property_id, complaint_id, author_user_id, body) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111cb05',
   '00000000-0000-0000-0000-000000000011','Looking into it');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-0-a.jpg','{}'),
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-1-b.jpg','{}'),
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb04/1-0-ok.jpg','{}');

-- Storage delete policy helper.
SELECT pg_temp.assert_eq(public.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-0-a.jpg')::int, 1,
  'B10: creator may delete an unregistered upload of a fresh complaint');
SELECT pg_temp.assert_eq(public.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000021',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-0-a.jpg')::int, 0,
  'B10: another user may not delete it');
SELECT pg_temp.assert_eq(public.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb04/1-0-ok.jpg')::int, 0,
  'B10: an upload already registered in documents may not be deleted');

SET LOCAL storage.allow_delete_query = 'true';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-1-b.jpg'
$sql$), 0, 'B10: storage delete of another student''s complaint upload is denied');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb01')$sql$,
  'COMPLAINT_FORBIDDEN', 'B10: another student cannot discard the complaint');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cb01/1-1-b.jpg'
$sql$), 1, 'B10: the creator removes their own failed upload');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb02')$sql$,
  'COMPLAINT_TOO_OLD', 'B10: a complaint older than 10 minutes is not discarded');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb03')$sql$,
  'COMPLAINT_FORBIDDEN', 'B10: a complaint raised by staff is not discarded by the student');
SELECT pg_temp.assert_eq((public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb04')->>'reason' = 'has_attachments')::int, 1,
  'B10: a complaint with an attached photo is kept');
SELECT pg_temp.assert_eq((public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb05')->>'reason' = 'has_comments')::int, 1,
  'B10: a complaint with a comment is kept');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb01');
  PERFORM pg_temp.assert_eq((r->>'discarded')::boolean::int, 1, 'B10: the creator discards their fresh complaint');
  PERFORM pg_temp.assert_eq(jsonb_array_length(r->'storage_paths'), 1, 'B10: the leftover upload path is returned');
  r := public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb01');
  PERFORM pg_temp.assert_eq((r->>'reason' = 'not_found')::int, 1, 'B10: a second discard is a no-op (not_found)');
END $$;
-- The guard still blocks a direct soft-delete (no RPC setting).
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.complaints SET deleted_at = now() WHERE id='11111111-1111-1111-1111-11111111cb07'$sql$,
  'B10: a student still cannot soft-delete a complaint directly');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (linked to Student 01)
SELECT pg_temp.assert_eq((public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb06')->>'discarded')::boolean::int, 1,
  'B10: a linked parent discards the fresh complaint they raised');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb07')$sql$,
  '42501', 'B10: anon cannot call fn_discard_own_failed_complaint');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id IN ('11111111-1111-1111-1111-11111111cb01','11111111-1111-1111-1111-11111111cb06') AND deleted_at IS NOT NULL), 2,
  'B10: discarded complaints are soft-deleted');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id IN ('11111111-1111-1111-1111-11111111cb02','11111111-1111-1111-1111-11111111cb03','11111111-1111-1111-1111-11111111cb04',
               '11111111-1111-1111-1111-11111111cb05','11111111-1111-1111-1111-11111111cb07') AND deleted_at IS NULL), 5,
  'B10: every refused complaint is still live');
ROLLBACK;

-- ---------- B11: fn_update_student_details -----------------------------------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', '98765 01234', 'S01.New@hostylia.test',
         NULL, 'MALE', 'IIT Coaching', NULL, NULL, NULL);
  PERFORM pg_temp.assert_eq((r->'changed' @> '["phone","email","academic_institute"]'::jsonb AND jsonb_array_length(r->'changed') = 3)::int, 1,
    'B11: admin edit reports exactly the changed fields');
  r := public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', '+919876501234', 'S01.New@hostylia.test',
         NULL, 'MALE', 'IIT Coaching', NULL, NULL, '');
  PERFORM pg_temp.assert_eq(jsonb_array_length(r->'changed'), 0, 'B11: same values again change nothing');
END $$;
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', '1000000021', NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_PHONE_TAKEN', 'B11: a phone used by another student (any format) is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL, 'adm-0002')
$sql$, 'ADMISSION_NUMBER_TAKEN', 'B11: an admission ID used in the same property is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', 'not a phone', NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'PHONE_INVALID', 'B11: a malformed phone is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, 'not-an-email', NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'EMAIL_INVALID', 'B11: a malformed email is refused');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A (Student 01 lives in block A)
SELECT pg_temp.assert_eq(jsonb_array_length(public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student One',
  '+919876501234', 'S01.New@hostylia.test', NULL, 'MALE', 'IIT Coaching', NULL, NULL)->'changed'), 1,
  'B11: in-scope warden edits the student');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden block B
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_EDIT_FORBIDDEN', 'B11: a warden of another block cannot edit the student');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_EDIT_FORBIDDEN', 'B11: an accountant cannot edit the student');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_EDIT_FORBIDDEN', 'B11: a student cannot use the staff edit');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_EDIT_FORBIDDEN', 'B11: a parent cannot use the staff edit');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_EDIT_FORBIDDEN', 'B11: a cross-tenant admin cannot edit the student');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110001', 'Student 01', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, '42501', 'B11: anon cannot call fn_update_student_details');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id='11111111-1111-1111-1111-111111110001'
  AND phone='+919876501234' AND email='s01.new@hostylia.test' AND full_name='Student One' AND admission_number='ADM-0001'), 1,
  'B11: phone stored as E.164, blank admission ID keeps the current one');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='STUDENT_PROFILE_UPDATED'
  AND entity_id='11111111-1111-1111-1111-111111110001'), 2, 'B11: one audit row per real change, none for the no-op');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='STUDENT_PROFILE_UPDATED'
  AND entity_id='11111111-1111-1111-1111-111111110001' AND actor_user_id='00000000-0000-0000-0000-000000000011'
  AND after_data = '{"full_name":"Student One"}'::jsonb AND before_data = '{"full_name":"Student 01"}'::jsonb), 1,
  'B11: the audit row holds only the changed fields');
-- Archived student.
UPDATE public.students SET deleted_at = now() WHERE id='11111111-1111-1111-1111-111111110003';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_student_details('11111111-1111-1111-1111-111111110003', 'Student 03', NULL, NULL, NULL, 'MALE', NULL, NULL, NULL)
$sql$, 'STUDENT_ARCHIVED', 'B11: an archived student cannot be edited');
ROLLBACK;

-- ---------- B11: fn_update_guardian_details ----------------------------------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
         'Parent 01', '9876509999', 'parent01@hostylia.test', 'Engineer',
         '{"line1":" 12 MG Road ","city":"Kota","state":"Rajasthan","pincode":"324005"}'::jsonb, 'Father');
  PERFORM pg_temp.assert_eq((r->'changed' @> '["phone","occupation","address","relationship"]'::jsonb
                             AND jsonb_array_length(r->'changed') = 4)::int, 1, 'B11: guardian edit reports the changed fields');
  PERFORM pg_temp.assert_eq((r->'warnings' = '["PORTAL_LOGIN_PHONE_UNCHANGED"]'::jsonb)::int, 1,
    'B11: changing a portal guardian''s phone warns that the login phone is unchanged');
END $$;
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+911000000041', NULL, NULL, NULL)
$sql$, 'GUARDIAN_PHONE_TAKEN', 'B11: a phone used by another guardian of the tenant is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d002',
    'Parent 02', '+911000000041', NULL, NULL, NULL)
$sql$, 'GUARDIAN_NOT_LINKED', 'B11: a guardian not linked to the student is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876509999', NULL, NULL, '{"line1":"x","country":"IN"}'::jsonb)
$sql$, 'ADDRESS_INVALID', 'B11: an unknown address key is refused');
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876509999', NULL, NULL, '{"pincode":"12345"}'::jsonb)
$sql$, 'ADDRESS_INVALID', 'B11: a pincode that is not 6 digits is refused');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b11'); -- property-wide warden of A1
SELECT pg_temp.assert_eq(jsonb_array_length(public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001',
  '11111111-1111-1111-1111-11111111d001', 'Parent One', '+919876509999', 'parent01@hostylia.test', 'Engineer',
  '{"line1":"12 MG Road","city":"Kota","state":"Rajasthan","pincode":"324005"}'::jsonb)->'changed'), 1,
  'B11: an in-scope (property-wide) warden edits the guardian; the trimmed address is unchanged');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- block-scoped warden
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876509999', NULL, NULL, NULL)
$sql$, 'GUARDIAN_EDIT_FORBIDDEN', 'B11: a block-scoped warden cannot edit guardians (web updateGuardianDetails rule)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876509999', NULL, NULL, NULL)
$sql$, 'GUARDIAN_EDIT_FORBIDDEN', 'B11: an accountant cannot edit guardians');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (the guardian themself)
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876500000', NULL, NULL, NULL)
$sql$, 'GUARDIAN_EDIT_FORBIDDEN', 'B11: a parent cannot use the staff guardian edit');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876500000', NULL, NULL, NULL)
$sql$, 'GUARDIAN_EDIT_FORBIDDEN', 'B11: a student cannot edit their guardian');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent 01', '+919876500000', NULL, NULL, NULL)
$sql$, 'GUARDIAN_EDIT_FORBIDDEN', 'B11: a cross-tenant admin cannot edit the guardian');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id='11111111-1111-1111-1111-11111111d001'
  AND phone='+919876509999' AND full_name='Parent One' AND address->>'line1'='12 MG Road'), 1,
  'B11: guardian row updated (E.164 phone, trimmed address)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians WHERE student_id='11111111-1111-1111-1111-111111110001'
  AND guardian_id='11111111-1111-1111-1111-11111111d001' AND relationship='Father'), 1, 'B11: link relationship updated');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='GUARDIAN_DETAILS_UPDATED'
  AND entity_id='11111111-1111-1111-1111-11111111d001'), 2, 'B11: one audit row per guardian edit');
-- Guardian also linked to Student 09 in property A2: an A1-only warden can no longer edit them
-- (phone repointing would reach the A2 link too); a tenant-wide hostel admin still can.
INSERT INTO public.student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110009','11111111-1111-1111-1111-11111111d001','FATHER',false);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b11'); -- property-wide warden of A1 only
SELECT pg_temp.assert_hint($sql$
  SELECT public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-11111111d001',
    'Parent One', '+919876508888', NULL, NULL, NULL)
$sql$, 'GUARDIAN_SCOPE_FORBIDDEN', 'B11: a warden cannot edit a guardian who is also linked to a student outside their scope');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A (tenant-wide)
SELECT pg_temp.assert_eq((jsonb_array_length(public.fn_update_guardian_details('11111111-1111-1111-1111-111111110001',
  '11111111-1111-1111-1111-11111111d001', 'Parent One', '+919876508888', NULL, NULL, NULL)->'changed') >= 1)::int, 1,
  'B11: a tenant-wide hostel admin edits a guardian linked across properties');
RESET ROLE;
ROLLBACK;

-- ---------- B22: fn_admin_update_complaint ------------------------------------
BEGIN;
-- ..cc01 A1 / block A, ASSIGNED to Warden A;  ..cc02 A1 / block A, IN_PROGRESS;  ..cc03 A1 / block A, SLA breached;
-- ..cc04 A2 (no blocks), OPEN and unassigned: inserted before the A2 warden fixture exists, so
-- trg_complaints_auto_assign finds no warden for it.
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, assigned_to, assigned_at, sla_due_at, sla_breached_at, created_by)
SELECT v.id::uuid, '11111111-1111-1111-1111-111111111111', v.prop::uuid, v.blk::uuid, v.stu::uuid,
       (SELECT id FROM public.complaint_categories WHERE property_id = v.prop::uuid AND deleted_at IS NULL ORDER BY name LIMIT 1),
       v.num, 'B22 complaint', 'Needs an admin', v.st, v.asg::uuid, CASE WHEN v.asg IS NULL THEN NULL ELSE now() END,
       now() + interval '1 day', v.breached::timestamptz, '00000000-0000-0000-0000-000000000010'
  FROM (VALUES
    ('11111111-1111-1111-1111-11111111cc01','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001','C-B22-0001','ASSIGNED','00000000-0000-0000-0000-000000000011',NULL),
    ('11111111-1111-1111-1111-11111111cc02','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110002','C-B22-0002','IN_PROGRESS','00000000-0000-0000-0000-000000000011',NULL),
    ('11111111-1111-1111-1111-11111111cc03','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110002','C-B22-0003','ASSIGNED','00000000-0000-0000-0000-000000000011',(now() - interval '1 hour')::text),
    ('11111111-1111-1111-1111-11111111cc04','11111111-1111-1111-1111-11111111a002',NULL,'11111111-1111-1111-1111-111111110001','C-B22-0004','OPEN',NULL,NULL)
  ) AS v(id, prop, blk, stu, num, st, asg, breached);
SELECT pg_temp.b_rpc_users();

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"assigned_to":"00000000-0000-0000-0000-000000000012"}')$sql$,
  'COMPLAINT_ASSIGNEE_INVALID', 'B22: a warden of another block cannot be assigned');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"assigned_to":null}')$sql$,
  'COMPLAINT_ASSIGNEE_REQUIRED', 'B22: an Assigned complaint cannot lose its warden');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"status":"CLOSED"}')$sql$,
  'COMPLAINT_CLOSE_AUTOMATIC', 'B22: closing is automatic');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"status":"REOPENED"}')$sql$,
  'COMPLAINT_USE_REOPEN_OVERRIDE', 'B22: reopening goes through the override');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc02', '{"status":"ASSIGNED"}')$sql$,
  'COMPLAINT_TRANSITION_INVALID', 'B22: In progress -> Assigned is not a legal move');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc02', '{"status":"RESOLVED"}')$sql$,
  'COMPLAINT_SUMMARY_REQUIRED', 'B22: resolving needs a summary');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"student_id":"11111111-1111-1111-1111-111111110002"}')$sql$,
  'COMPLAINT_PATCH_INVALID', 'B22: student / room edits stay on the web');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"title":"ab"}')$sql$,
  'COMPLAINT_IMMUTABLE', 'B22: the title can no longer be changed (CMP1)');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc02',
         '{"status":"RESOLVED","resolution_summary":"  Replaced the washer  "}');
  PERFORM pg_temp.assert_eq((r->>'status' = 'RESOLVED')::int, 1, 'B22: admin resolves with a summary');
  PERFORM pg_temp.assert_eq((r->'changed' @> '["status","resolution_summary"]'::jsonb
                             AND jsonb_array_length(r->'changed') = 2)::int, 1, 'B22: changed lists the patched fields');
  r := public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc02',
         '{"status":"RESOLVED","resolution_summary":"Replaced the washer"}');
  PERFORM pg_temp.assert_eq(jsonb_array_length(r->'changed'), 0, 'B22: the same patch twice changes nothing');
END $$;
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc03',
    jsonb_build_object('sla_due_at', to_char((now() + interval '2 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))$sql$,
  'COMPLAINT_IMMUTABLE', 'B22: SLA due can no longer be moved through the admin RPC (CMP1)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b22'); -- admin of property A2 only
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"priority":"LOW"}')$sql$,
  'COMPLAINT_FORBIDDEN', 'B22: an admin of another property cannot edit (property-scoped check)');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc04',
         '{"assigned_to":"00000000-0000-0000-0000-000000000b23"}');
  PERFORM pg_temp.assert_eq((r->>'status' = 'ASSIGNED')::int, 1, 'B22: assigning a warden to an open complaint makes it Assigned');
  PERFORM pg_temp.assert_eq((r->'changed' = '["assigned_to","status"]'::jsonb)::int, 1,
    'B22: assignment and status reported as changed');
END $$;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"priority":"LOW"}')$sql$,
  'COMPLAINT_FORBIDDEN', 'B22: a warden cannot use the admin edit');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"priority":"LOW"}')$sql$,
  'COMPLAINT_FORBIDDEN', 'B22: a cross-tenant admin cannot edit');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111cc01', '{"priority":"LOW"}')$sql$,
  '42501', 'B22: anon cannot call fn_admin_update_complaint');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cc02'
  AND status='RESOLVED' AND resolved_by='00000000-0000-0000-0000-000000000010' AND resolution_summary='Replaced the washer'
  AND title='B22 complaint'), 1, 'B22: resolved with resolved_by and the trimmed summary; title unchanged');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cc03'
  AND sla_breached_at IS NOT NULL), 1,
  'B22: the refused SLA move left the breach untouched');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cc04'
  AND assigned_to='00000000-0000-0000-0000-000000000b23' AND assigned_at IS NOT NULL), 1, 'B22: assignee and assigned_at written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cc01'
  AND assigned_to='00000000-0000-0000-0000-000000000011' AND status='ASSIGNED' AND title='B22 complaint'), 1,
  'B22: refused calls left the complaint untouched');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE entity_id='11111111-1111-1111-1111-11111111cc01'), 0,
  'B22: refused calls wrote no audit row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action='COMPLAINT_UPDATED_BY_ADMIN'
  AND entity_id='11111111-1111-1111-1111-11111111cc02' AND metadata->>'channel'='mobile'
  AND metadata->>'complaint_number'='C-B22-0002'), 1, 'B22: one audit row for the real change, none for the replay');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 cash payments (B12)
--   20261208090900_record_cash_payment_idempotent.sql
-- Seed handles: invoice ..0e02 = Student 02, A1, PARTIALLY_PAID, balance 6,15,000 paise;
-- invoice ..0e01 = PAID. Uses pg_temp.assert_hint from the B20/B13/B21 section above.
-- Everything runs in one transaction and is rolled back.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
DO $$
DECLARE r1 jsonb; r2 jsonb;
BEGIN
  r1 := public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1201', '11111111-1111-1111-1111-111111110e02',
          'CASH', 1000, '  RCPT-1  ', NULL, NULL);
  PERFORM pg_temp.assert_eq((r1->>'replayed' = 'false')::int, 1, 'B12: first call records a payment');
  r2 := public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1201', '11111111-1111-1111-1111-111111110e02',
          'CASH', 1000, '  RCPT-1  ', NULL, NULL);
  PERFORM pg_temp.assert_eq((r2->>'replayed' = 'true')::int, 1, 'B12: same key replays');
  PERFORM pg_temp.assert_eq((r2->>'payment_id' = r1->>'payment_id')::int, 1, 'B12: replay returns the first payment');
END $$;
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1201',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 2000)$sql$,
  'IDEMPOTENCY_KEY_REUSED', 'B12: same key with a different amount is rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1202',
  '11111111-1111-1111-1111-111111110e02', 'CARD', 1000)$sql$,
  'PAYMENT_MODE_INVALID', 'B12: online-only mode is rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1202',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 99999999)$sql$,
  'AMOUNT_EXCEEDS_BALANCE', 'B12: amount over the outstanding balance is rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1202',
  '11111111-1111-1111-1111-111111110e01', 'CASH', 1000)$sql$,
  'INVOICE_NOT_PAYABLE', 'B12: a PAID invoice is not payable');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, no payments_create
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1203',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'PAYMENT_FORBIDDEN', 'B12: a warden without payments_create is forbidden');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1204',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'INVOICE_NOT_FOUND', 'B12: a cross-tenant invoice is not found');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1205',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  '42501', 'B12: anon cannot call fn_record_cash_payment');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b1201' AND amount_paise = 1000
    AND offline_reference = 'RCPT-1' AND recorded_by = '00000000-0000-0000-0000-000000000013'), 1,
  'B12: the same key twice gave one payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs
  WHERE action = 'MANUAL_PAYMENT_RECORDED' AND after_data->>'client_request_id' = '11111111-1111-1111-1111-1111111b1201'
    AND after_data->>'channel' = 'mobile' AND actor_user_id = '00000000-0000-0000-0000-000000000013'), 1,
  'B12: one audit row for the payment, none for the replay');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id IN ('11111111-1111-1111-1111-1111111b1202','11111111-1111-1111-1111-1111111b1203',
                              '11111111-1111-1111-1111-1111111b1204','11111111-1111-1111-1111-1111111b1205')), 0,
  'B12: refused calls recorded nothing');
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 parent complaint photos + parent reads (B14, B15)
--   20261208091300_parent_complaint_media.sql
--   20261208091400_parent_leave_read_and_contacts.sql
-- Reuses pg_temp.complaint_media_fixtures (Tenant B complaint cb01 + objects under ca01 / ca02 /
-- Tenant B / spoofed / wrong-property folders) and pg_temp.assert_hint from the sections above.
-- Parent 01 (..040, guardian d001) = Student 01 (every flag on); Parent 02 (..041) = Student 02;
-- Parent B01 (..102) = Tenant B. Everything is rolled back.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.parent_complaint_media_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.complaint_media_fixtures();
  -- cd01: raised by Parent 01 for Student 01 (fresh).  cd02: raised by Parent 02 for Student 02.
  INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number,
                                 title, description, status, sla_due_at, created_by)
  SELECT v.id::uuid, '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
         '11111111-1111-1111-1111-11111111b001', v.student_id::uuid,
         (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001'
           ORDER BY display_order LIMIT 1),
         v.num, 'Parent complaint', 'B14 fixture', 'OPEN', now() + interval '1 day', v.created_by::uuid
    FROM (VALUES
      ('11111111-1111-1111-1111-11111111cd01', '11111111-1111-1111-1111-111111110001', 'C-B14-0001', '00000000-0000-0000-0000-000000000040'),
      ('11111111-1111-1111-1111-11111111cd02', '11111111-1111-1111-1111-111111110002', 'C-B14-0002', '00000000-0000-0000-0000-000000000041')
    ) AS v(id, student_id, num, created_by);
  -- Photo metadata the students filed with ca01 / ca02.
  INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path,
                                original_filename, mime_type, size_bytes, status, verification_status)
  VALUES
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111ca01',
     'PHOTO','complaint-media',
     '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg',
     'own.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111ca02',
     'PHOTO','complaint-media',
     '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/peer.jpg',
     'peer.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED');
END $$;

-- ---------- B14: parent reads and uploads complaint photos -------------------
BEGIN;
SELECT pg_temp.parent_complaint_media_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
-- Read: the child's complaint photos only.
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg'), 1,
  'B14: parent reads the photo on their child''s complaint (raised by the student)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/%'), 0,
  'B14: parent cannot read another child''s complaint photos');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0,
  'B14: parent cannot read another tenant''s photos (incl. own child''s complaint id under Tenant B folders)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/%'), 0,
  'B14: child''s complaint id under the wrong property folder is not readable');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_type = 'COMPLAINT'
  AND owner_id = '11111111-1111-1111-1111-11111111ca01'), 1, 'B14: parent reads the child''s complaint documents row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_type = 'COMPLAINT'
  AND owner_id = '11111111-1111-1111-1111-11111111ca02'), 0, 'B14: parent cannot read another child''s complaint documents');
-- Upload: only into a complaint the parent raised.
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-leak.jpg')$sql$), 1,
  'B14: parent uploads into the folder of a complaint they raised');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/1-0-x.jpg')$sql$,
  '42501', 'B14: parent cannot upload into the child''s own (student-raised) complaint');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd02/1-0-x.jpg')$sql$,
  '42501', 'B14: parent cannot upload into another parent''s complaint for another child');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/11111111-1111-1111-1111-11111111cd01/1-0-x.jpg')$sql$,
  '42501', 'B14: parent cannot upload their complaint id under another tenant''s folders');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/11111111-1111-1111-1111-11111111cd01/1-0-x.jpg')$sql$,
  '42501', 'B14: parent cannot upload their complaint id under the wrong property folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/deep/1-0-x.jpg')$sql$,
  '42501', 'B14: parent uploads must sit directly in the complaint folder');
-- documents row for the upload.
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-leak.jpg',
  'leak.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000040')$sql$), 1,
  'B14: parent registers the photo on their own complaint');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_id = '11111111-1111-1111-1111-11111111cd01'), 1,
  'B14: parent reads back their own complaint photo row');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/own.jpg',
  'own2.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000040')$sql$,
  '42501', 'B14: documents path must be inside the complaint''s own folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111ca01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/2-0-x.jpg',
  'x.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000040')$sql$,
  '42501', 'B14: parent cannot attach a documents row to a complaint they did not raise');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/3-0-x.jpg',
  'x.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000041')$sql$,
  '42501', 'B14: created_by must be the caller');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/4-0-x.jpg',
  'x.jpg','image/jpeg',1000,'AVAILABLE','VERIFIED','00000000-0000-0000-0000-000000000040')$sql$,
  '42501', 'B14: parent cannot insert a VERIFIED documents row');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'AADHAAR','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/5-0-x.jpg',
  'x.jpg','image/jpeg',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000040')$sql$,
  '42501', 'B14: parent cannot insert a non-PHOTO document type');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id,
  document_type, storage_bucket, storage_path, original_filename, mime_type, size_bytes, status, verification_status, created_by)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cd01',
  'PHOTO','complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/6-0-x.pdf',
  'x.pdf','application/pdf',1000,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000040')$sql$,
  '42501', 'B14: parent cannot insert a non-image documents row');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02 (Student 02)
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/%'), 1,
  'B14: Parent 02 reads Student 02''s complaint photo');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111c%01/%'), 0,
  'B14: Parent 02 cannot read Student 01''s photos (student- or parent-raised)');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000102'); -- Parent B01 (Tenant B)
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0, 'B14: cross-tenant parent reads no Tenant A photos');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_type = 'COMPLAINT'
  AND tenant_id = '11111111-1111-1111-1111-111111111111'), 0, 'B14: cross-tenant parent reads no Tenant A complaint documents');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01: student policies unchanged
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca02/%'), 0,
  'B14: student read scope unchanged (no peer photos)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '%/1-0-%'), 1,
  'B14: only the parent''s own-complaint upload landed');
ROLLBACK;

-- B14: relationship flags and revocation.
BEGIN;
SELECT pg_temp.parent_complaint_media_fixtures();
-- can_view_complaints off: no reads (storage or documents); upload into own complaint still allowed.
UPDATE public.student_guardians SET can_view_complaints = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 0,
  'B14: can_view_complaints=false -> no photo reads');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.documents WHERE owner_id = '11111111-1111-1111-1111-11111111ca01'), 0,
  'B14: can_view_complaints=false -> no documents reads');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-a.jpg')$sql$), 1,
  'B14: upload does not depend on can_view_complaints (helper bypasses the complaints read policy)');
RESET ROLE;
-- can_create_complaints off: no uploads.
UPDATE public.student_guardians SET can_view_complaints = true, can_create_complaints = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-b.jpg')$sql$,
  '42501', 'B14: can_create_complaints=false -> no upload');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 1,
  'B14: can_create_complaints=false keeps reads');
RESET ROLE;
-- Link unlinked: nothing.
UPDATE public.student_guardians SET can_create_complaints = true, unlinked_at = now()
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0, 'B14: unlinked parent reads nothing');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-c.jpg')$sql$,
  '42501', 'B14: unlinked parent cannot upload');
RESET ROLE;
ROLLBACK;

-- B14: guardian portal access off / soft-deleted complaint.
BEGIN;
SELECT pg_temp.parent_complaint_media_fixtures();
UPDATE public.guardians SET portal_access_enabled = false WHERE id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0, 'B14: guardian account portal off -> no reads');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('complaint-media',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cd01/1-0-d.jpg')$sql$,
  '42501', 'B14: guardian account portal off -> no upload');
RESET ROLE;
UPDATE public.guardians SET portal_access_enabled = true WHERE id = '11111111-1111-1111-1111-11111111d001';
UPDATE public.complaints SET deleted_at = now() WHERE id = '11111111-1111-1111-1111-11111111ca01';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111ca01/%'), 0,
  'B14: photos of a soft-deleted complaint are not readable by the parent');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.can_guardian_view_complaint_document(
  '00000000-0000-0000-0000-000000000040','11111111-1111-1111-1111-11111111ca01','11111111-1111-1111-1111-111111111111')$sql$,
  '42501', 'B14: anon cannot call the guardian complaint-document helpers');
RESET ROLE;
ROLLBACK;

-- ---------- B15: leave_requests parent read ------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.parent_leave_fixtures() RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.leave_requests (id, tenant_id, property_id, block_id, student_id, allocation_id, start_date, end_date, reason, status)
  VALUES
    ('11111111-1111-1111-1111-11111111b151','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1',
     current_date + 1, current_date + 3, 'Going home for a family function', 'PENDING'),
    ('11111111-1111-1111-1111-11111111b152','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-1111111100a2',
     current_date + 1, current_date + 2, 'Medical appointment', 'PENDING');
$$;

BEGIN;
SELECT pg_temp.parent_leave_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE id = '11111111-1111-1111-1111-11111111b151'), 1,
  'B15: linked parent with can_view_attendance reads the child''s leave request');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE id = '11111111-1111-1111-1111-11111111b152'), 0,
  'B15: parent cannot read another child''s leave request');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.leave_requests SET remarks = 'x'
  WHERE id = '11111111-1111-1111-1111-11111111b151'$sql$), 0, 'B15: parent cannot update a leave request');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE id = '11111111-1111-1111-1111-11111111b152'), 1,
  'B15: Parent 02 reads Student 02''s leave request');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000102'); -- Parent B01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE tenant_id = '11111111-1111-1111-1111-111111111111'), 0,
  'B15: cross-tenant parent reads no leave requests');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (existing policy unchanged)
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE id IN
  ('11111111-1111-1111-1111-11111111b151','11111111-1111-1111-1111-11111111b152')), 1, 'B15: student still reads only their own leave');
RESET ROLE;
UPDATE public.student_guardians SET can_view_attendance = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE student_id = '11111111-1111-1111-1111-111111110001'), 0,
  'B15: can_view_attendance=false -> no leave rows');
RESET ROLE;
UPDATE public.student_guardians SET can_view_attendance = true, portal_access_enabled = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE student_id = '11111111-1111-1111-1111-111111110001'), 0,
  'B15: link portal access off -> no leave rows');
RESET ROLE;
UPDATE public.student_guardians SET portal_access_enabled = true, unlinked_at = now()
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.leave_requests WHERE student_id = '11111111-1111-1111-1111-111111110001'), 0,
  'B15: unlinked parent -> no leave rows');
RESET ROLE;
ROLLBACK;

-- ---------- B15: fn_parent_hostel_contacts ---------------------------------------
-- Roster for property A1 (Student 01 = block b001). Shift times are relative to "now" in the
-- property timezone so the test does not depend on the wall clock.
CREATE OR REPLACE FUNCTION pg_temp.hostel_contacts_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_now time := (now() AT TIME ZONE (SELECT timezone FROM public.properties WHERE id = '11111111-1111-1111-1111-11111111a001'))::time;
  v_today date := (now() AT TIME ZONE (SELECT timezone FROM public.properties WHERE id = '11111111-1111-1111-1111-11111111a001'))::date;
BEGIN
  UPDATE public.properties SET phone = '+918000000001', email = 'office@acme.test'
   WHERE id = '11111111-1111-1111-1111-11111111a001';
  INSERT INTO public.property_staff (id, tenant_id, property_id, full_name, phone, designation, block_id,
                                     shift_name, shift_start, shift_end, status, deleted_at)
  VALUES
    -- On duty: block A, no shift times.
    ('11111111-1111-1111-1111-11111111b5a1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Block A','+919800000001','WARDEN','11111111-1111-1111-1111-11111111b001',NULL,NULL,NULL,'ACTIVE',NULL),
    -- On duty: property-wide, shift covering now (wraps past midnight when needed).
    ('11111111-1111-1111-1111-11111111b5a2','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Shift Now','+919800000002','WARDEN',NULL,'Current',v_now - interval '1 hour',v_now + interval '1 hour','ACTIVE',NULL),
    -- Off duty: other block.
    ('11111111-1111-1111-1111-11111111b5a3','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Block B','+919800000003','WARDEN','11111111-1111-1111-1111-11111111b002',NULL,NULL,NULL,'ACTIVE',NULL),
    -- Off duty: shift starts in an hour.
    ('11111111-1111-1111-1111-11111111b5a4','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Later Shift','+919800000004','WARDEN',NULL,'Later',v_now + interval '1 hour',v_now + interval '2 hours','ACTIVE',NULL),
    -- Off duty: marked ABSENT today.
    ('11111111-1111-1111-1111-11111111b5a5','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Absent','+919800000005','WARDEN',NULL,NULL,NULL,NULL,'ACTIVE',NULL),
    -- Off duty: not a warden / on leave / removed.
    ('11111111-1111-1111-1111-11111111b5a6','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Security','+919800000006','SECURITY',NULL,NULL,NULL,NULL,'ACTIVE',NULL),
    ('11111111-1111-1111-1111-11111111b5a7','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster On Leave','+919800000007','WARDEN',NULL,NULL,NULL,NULL,'ON_LEAVE',NULL),
    ('11111111-1111-1111-1111-11111111b5a8','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'Roster Removed','+919800000008','WARDEN',NULL,NULL,NULL,NULL,'ACTIVE',now());
  INSERT INTO public.property_staff_attendance (tenant_id, property_id, staff_id, attendance_date, status)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
          '11111111-1111-1111-1111-11111111b5a5', v_today, 'ABSENT');
END $$;

BEGIN;
SELECT pg_temp.hostel_contacts_fixtures();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 -> Student 01
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001');
  PERFORM pg_temp.assert_eq((r->'property'->>'id' = '11111111-1111-1111-1111-11111111a001')::int, 1, 'B15: contacts return the child''s property');
  PERFORM pg_temp.assert_eq((r->'property'->>'phone' = '+918000000001' AND r->'property'->>'email' = 'office@acme.test')::int, 1,
    'B15: office phone + email returned');
  PERFORM pg_temp.assert_eq(jsonb_array_length(r->'on_duty'), 2, 'B15: exactly the two on-duty roster wardens');
  PERFORM pg_temp.assert_eq((r->'on_duty'->0->>'name' = 'Roster Block A')::int, 1, 'B15: block-specific warden listed first');
  PERFORM pg_temp.assert_eq((r->'on_duty'->1->>'name' = 'Roster Shift Now' AND r->'on_duty'->1->>'shift_name' = 'Current')::int, 1,
    'B15: warden whose shift covers now is listed');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(r->'on_duty') e
    WHERE e->>'source' = 'ROSTER' AND e->>'phone' IS NOT NULL), 2, 'B15: ROSTER entries carry the roster phone');
END $$;
-- Contacts do not depend on can_view_attendance (emergency contact is always allowed).
RESET ROLE;
UPDATE public.student_guardians SET can_view_attendance = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq(jsonb_array_length(public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')->'on_duty'), 2,
  'B15: contacts still allowed with can_view_attendance=false');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110002')$sql$,
  'CONTACTS_FORBIDDEN', 'B15: parent cannot read contacts for another child');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_parent_hostel_contacts('77777777-0000-0000-0000-0000000000b5')$sql$,
  'CONTACTS_FORBIDDEN', 'B15: an unknown student id is FORBIDDEN, not NOT_FOUND (no existence oracle)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 self
SELECT pg_temp.assert_eq(jsonb_array_length(public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')->'on_duty'), 2,
  'B15: the student may read their own hostel contacts');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000102'); -- Parent B01
SELECT pg_temp.assert_hint($sql$SELECT public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')$sql$,
  'CONTACTS_FORBIDDEN', 'B15: cross-tenant parent is forbidden');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (not a guardian)
SELECT pg_temp.assert_hint($sql$SELECT public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')$sql$,
  'CONTACTS_FORBIDDEN', 'B15: staff are not guardians (use the staff screens)');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')$sql$,
  '42501', 'B15: anon cannot call fn_parent_hostel_contacts');
RESET ROLE;
UPDATE public.student_guardians SET unlinked_at = now()
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110001')$sql$,
  'CONTACTS_FORBIDDEN', 'B15: unlinked parent is forbidden');
RESET ROLE;
ROLLBACK;

-- ROLE fallback: no roster -> active WARDEN role assignments for the property / block, never a phone.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02 -> Student 02 (block b001)
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110002');
  PERFORM pg_temp.assert_ge(jsonb_array_length(r->'on_duty'), 1, 'B15: ROLE fallback lists the property''s wardens');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(r->'on_duty') e WHERE e->>'source' <> 'ROLE'), 0,
    'B15: fallback entries are all ROLE');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(r->'on_duty') e WHERE e->>'phone' IS NOT NULL), 0,
    'B15: ROLE entries never expose a personal phone');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(r->'on_duty') e WHERE e->>'block_name' = 'Block B'), 0,
    'B15: a warden scoped to another block is not listed');
END $$;
RESET ROLE;
-- Revoked assignment drops out.
UPDATE public.role_assignments SET is_active = false
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041');
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_parent_hostel_contacts('11111111-1111-1111-1111-111111110002')->'on_duty') e WHERE e->>'block_name' = 'Block A'), 0,
  'B15: an inactive warden assignment is not listed');
RESET ROLE;
ROLLBACK;

-- ---------- B16: device_push_tokens (self-only) -----------------------------------
-- Tokens are user-scoped (no tenant_id requirement): every check is "own rows only", plus the
-- optional tenant_id must be a tenant the caller belongs to.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (Tenant A)
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT public.fn_register_push_token(
  'ExponentPushToken[b16-s01]', 'android', 'install-s01', '11111111-1111-1111-1111-111111111111', '2.0.0', 'en-IN')) r), 1,
  'B16: student registers own token');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens
  WHERE expo_push_token = 'ExponentPushToken[b16-s01]' AND user_id = '00000000-0000-0000-0000-000000000020' AND locale = 'en'), 1,
  'B16: owner reads own token (locale is always en, D-EN)');
SELECT public.fn_register_push_token('ExponentPushToken[b16-s01]', 'android', 'install-s01', NULL, '2.0.1', NULL);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens), 1,
  'B16: re-register is an upsert (one row; caller sees only own rows)');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_register_push_token('not-a-token', 'android', NULL, NULL, NULL, NULL)$sql$,
  'PUSH_TOKEN_INVALID', 'B16: malformed token rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_register_push_token('ExponentPushToken[b16-x]', 'web', NULL, NULL, NULL, NULL)$sql$,
  'PUSH_PLATFORM_INVALID', 'B16: unknown platform rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_register_push_token('ExponentPushToken[b16-x]', 'ios', NULL,
  '22222222-2222-2222-2222-222222222222', NULL, NULL)$sql$,
  'PUSH_TENANT_FORBIDDEN', 'B16: cannot attach a device to a tenant the caller is not a member of');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.device_push_tokens (user_id, expo_push_token, platform)
  VALUES ('00000000-0000-0000-0000-000000000020', 'ExponentPushToken[b16-direct]', 'ios')$sql$,
  '42501', 'B16: direct insert denied (writes only through the RPC)');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.device_push_tokens SET failure_count = 0$sql$,
  '42501', 'B16: direct update denied');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02, same tenant
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens WHERE expo_push_token = 'ExponentPushToken[b16-s01]'), 0,
  'B16: same-tenant peer cannot read another user''s token');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM public.device_push_tokens
  WHERE expo_push_token = 'ExponentPushToken[b16-s01]'$sql$), 0, 'B16: same-tenant peer cannot delete another user''s token');
SELECT public.fn_unregister_push_token('ExponentPushToken[b16-s01]');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Hostel Admin A: staff get no special access
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens), 0, 'B16: hostel admin reads no one else''s tokens');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000101'); -- Student B01, other tenant
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens), 0, 'B16: cross-tenant user reads no tokens');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens WHERE expo_push_token = 'ExponentPushToken[b16-s01]'
  AND user_id = '00000000-0000-0000-0000-000000000020'), 1, 'B16: unregistering someone else''s token is a no-op');

SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.device_push_tokens$sql$, '42501', 'B16: anon cannot read tokens');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_register_push_token('ExponentPushToken[b16-anon]', 'ios', NULL, NULL, NULL, NULL)$sql$,
  '42501', 'B16: anon cannot register');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_unregister_push_token('ExponentPushToken[b16-s01]')$sql$,
  '42501', 'B16: anon cannot unregister');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.background_jobs$sql$, '42501', 'B16: anon cannot read background_jobs');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.background_jobs$sql$, '42501',
  'B16: authenticated cannot read background_jobs');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.fn_claim_background_jobs('PUSH_NOTIFICATION', 10, 'x')$sql$,
  '42501', 'B16: authenticated cannot claim jobs');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.fn_push_dispatch_payloads(ARRAY[]::uuid[])$sql$,
  '42501', 'B16: authenticated cannot load push payloads (tokens)');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_record_push_token_failures(ARRAY['ExponentPushToken[b16-s01]'], 1)$sql$,
  '42501', 'B16: authenticated cannot prune tokens');

-- One device, one user: Student 02 signs in on Student 01's phone and registers the same token.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021');
-- An older app build still sends a non-English device locale: accepted, stored as 'en' (D-EN).
SELECT public.fn_register_push_token('ExponentPushToken[b16-s01]', 'ios', 'install-s01', NULL, '2.0.1', 'hi-IN');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens WHERE expo_push_token = 'ExponentPushToken[b16-s01]'), 1,
  'B16: register re-assigns the token to the new user');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens
  WHERE expo_push_token = 'ExponentPushToken[b16-s01]' AND locale = 'en'), 1,
  'B16: a non-English device locale is stored as en (English-only push, D-EN)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens WHERE expo_push_token = 'ExponentPushToken[b16-s01]'), 0,
  'B16: previous owner no longer sees (or receives pushes on) the re-assigned token');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021');
SELECT public.fn_unregister_push_token('ExponentPushToken[b16-s01]');
SELECT public.fn_unregister_push_token('ExponentPushToken[b16-s01]'); -- idempotent
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens), 0, 'B16: owner unregisters own token');
RESET ROLE;
ROLLBACK;

-- ---------- B16: push enqueue trigger + worker RPCs ---------------------------------
CREATE OR REPLACE FUNCTION pg_temp.b16_push_jobs(_notification_key text) RETURNS bigint
LANGUAGE sql AS $$
  SELECT count(*) FROM public.background_jobs j
   WHERE j.job_type = 'PUSH_NOTIFICATION'
     AND j.payload->>'notification_id' IN (SELECT n.id::text FROM public.notifications n WHERE n.idempotency_key = _notification_key);
$$;

CREATE OR REPLACE FUNCTION pg_temp.b16_job_id(_notification_key text) RETURNS uuid
LANGUAGE sql AS $$
  SELECT j.id FROM public.background_jobs j
   WHERE j.job_type = 'PUSH_NOTIFICATION'
     AND j.payload->>'notification_id' IN (SELECT n.id::text FROM public.notifications n WHERE n.idempotency_key = _notification_key)
   LIMIT 1;
$$;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01, token scoped to Tenant A
SELECT public.fn_register_push_token('ExponentPushToken[b16-s01]', 'android', 'install-s01',
  '11111111-1111-1111-1111-111111111111', '2.0.0', 'en');
RESET ROLE;

SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
  '00000000-0000-0000-0000-000000000020', 'B16_TEST', 'b16_test', '{"title":"Test","body":"","audience":"STUDENT"}', 'b16:t:1');
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:1'), 1, 'B16: unread IN_APP row for a user with a token enqueues one push job');
SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
  '00000000-0000-0000-0000-000000000020', 'B16_TEST', 'b16_test', '{}', 'b16:t:1');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs WHERE job_type = 'PUSH_NOTIFICATION'), 1,
  'B16: a duplicate notification (same idempotency key) adds no job');

SELECT public.fn_enqueue_in_app_notification('22222222-2222-2222-2222-222222222222', NULL,
  '00000000-0000-0000-0000-000000000020', 'B16_TEST', 'b16_test', '{}', 'b16:t:2');
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:2'), 0, 'B16: a token scoped to Tenant A gets no Tenant B pushes');

SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', NULL,
  '00000000-0000-0000-0000-000000000010', 'B16_TEST', 'b16_test', '{}', 'b16:t:3');
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:3'), 0, 'B16: a user without tokens gets no job');

INSERT INTO public.notifications (tenant_id, recipient_user_id, event_type, channel, template_key, status, idempotency_key, read_at)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000020', 'B16_TEST', 'IN_APP', 'b16_test', 'DELIVERED', 'b16:t:4', now()),
       ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000020', 'B16_TEST', 'SMS', 'b16_test', 'PENDING', 'b16:t:5', NULL);
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:4') + pg_temp.b16_push_jobs('b16:t:5'), 0,
  'B16: read rows and non-IN_APP rows are not pushed');

-- Multi-row statement (notice broadcast shape): one job per row.
INSERT INTO public.notifications (tenant_id, recipient_user_id, event_type, channel, template_key, status, idempotency_key)
SELECT '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000020', 'NOTICE_BROADCAST', 'IN_APP', 'b16_test',
       'DELIVERED', 'b16:bulk:' || g
  FROM generate_series(1, 3) g;
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:bulk:1') + pg_temp.b16_push_jobs('b16:bulk:2') + pg_temp.b16_push_jobs('b16:bulk:3'), 3,
  'B16: a multi-row insert enqueues one job per row');

-- Never push what the bell hides: unverified student -> only KYC_APPROVED / KYC_REJECTED.
UPDATE public.documents SET verification_status = 'PENDING'
 WHERE owner_type = 'STUDENT' AND owner_id = '11111111-1111-1111-1111-111111110001';
SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', NULL,
  '00000000-0000-0000-0000-000000000020', 'NOTICE_BROADCAST', 'b16_test', '{}', 'b16:t:6');
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:6'), 0, 'B16: the trigger skips an unverified student''s non-KYC rows');
SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', NULL,
  '00000000-0000-0000-0000-000000000020', 'KYC_REJECTED', 'b16_test', '{}', 'b16:t:7');
SELECT pg_temp.assert_eq(pg_temp.b16_push_jobs('b16:t:7'), 1, 'B16: KYC decisions still reach an unverified student');
UPDATE public.documents SET verification_status = 'VERIFIED'
 WHERE owner_type = 'STUDENT' AND owner_id = '11111111-1111-1111-1111-111111110001';

-- Worker RPCs (service role).
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_push_dispatch_payloads(ARRAY[
  (SELECT id FROM public.notifications WHERE idempotency_key = 'b16:t:1')])
  WHERE is_readable AND NOT is_read AND tokens = ARRAY['ExponentPushToken[b16-s01]']), 1,
  'B16: payload loader returns the row, readability and the recipient''s tokens');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE idempotency_key = 'b16:t:2' AND read_at IS NULL), 1,
  'B16: (precondition) Student 01 has an unread Tenant B row');
SELECT pg_temp.assert_eq((SELECT unread_count::bigint FROM public.fn_push_dispatch_payloads(ARRAY[
  (SELECT id FROM public.notifications WHERE idempotency_key = 'b16:t:1')])),
  (SELECT LEAST(count(*), 100) FROM public.notifications
    WHERE recipient_user_id = '00000000-0000-0000-0000-000000000020' AND channel = 'IN_APP' AND read_at IS NULL
      AND tenant_id = '11111111-1111-1111-1111-111111111111'),
  'B16: the push badge counts only the row tenant''s unread rows (a Tenant B row does not change it)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_background_jobs('PUSH_NOTIFICATION', 500, 'rls-test')), 5,
  'B16: claim returns every due push job');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_background_jobs('PUSH_NOTIFICATION', 500, 'rls-test')), 0,
  'B16: claimed jobs are not claimed twice');
SELECT public.fn_finish_background_job(pg_temp.b16_job_id('b16:t:1'), 'FAILED', 'ticket error for ExponentPushToken[b16-s01]', NULL);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs WHERE id = pg_temp.b16_job_id('b16:t:1')
  AND status = 'PENDING' AND run_after > now() AND attempt_count = 1
  AND last_error LIKE '%ExpoPushToken[redacted]%' AND last_error NOT LIKE '%b16-s01%'), 1,
  'B16: FAILED with attempts left -> PENDING with backoff and a redacted error');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_background_jobs('PUSH_NOTIFICATION', 500, 'rls-test')), 0,
  'B16: a backed-off job is not claimed before run_after');
SELECT public.fn_finish_background_job(pg_temp.b16_job_id('b16:t:7'), 'COMPLETED', NULL, NULL);
SELECT public.fn_finish_background_job(pg_temp.b16_job_id('b16:t:7'), 'FAILED', 'late', NULL);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs WHERE id = pg_temp.b16_job_id('b16:t:7')
  AND status = 'COMPLETED' AND completed_at IS NOT NULL), 1, 'B16: finishing an already finished job is a no-op');
RESET ROLE;
UPDATE public.background_jobs SET attempt_count = max_attempts WHERE id = pg_temp.b16_job_id('b16:bulk:1');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((SELECT public.fn_finish_background_jobs(jsonb_build_array(
  jsonb_build_object('id', pg_temp.b16_job_id('b16:bulk:1'), 'status', 'FAILED', 'error', 'expo_http_503')))), 1,
  'B16: batch finish processes each result');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs WHERE id = pg_temp.b16_job_id('b16:bulk:1')
  AND status = 'DEAD_LETTER'), 1, 'B16: FAILED on the last attempt -> DEAD_LETTER');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_finish_background_job(gen_random_uuid(), 'DONE', NULL, NULL)$sql$,
  'JOB_STATUS_INVALID', 'B16: unknown finish status rejected');
SELECT pg_temp.assert_eq((SELECT public.fn_record_push_token_failures(ARRAY['ExponentPushToken[b16-s01]'], 1)), 1,
  'B16: a token that reached the failure limit is pruned');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.device_push_tokens), 0, 'B16: pruned token is gone');
RESET ROLE;
ROLLBACK;

-- ---------- B18: Hostel Admin support replies -----------------------------------------
-- Fixture (superuser): Tenant A ticket ...0001 (OPEN) with a thread of own reply, a Hostylia
-- support reply, a support-only internal note and a colleague's (Admin A2) reply; Tenant A ticket
-- ...0002 CLOSED; Tenant A ticket ...0003 RESOLVED; Tenant B ticket ...0004.
BEGIN;
INSERT INTO public.support_tickets (id, tenant_id, created_by, subject, category, priority, status, description) VALUES
  ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010',
   'B18 open', 'OTHER', 'MEDIUM', 'WAITING_FOR_ADMIN', 'B18 fixture ticket'),
  ('18181818-1818-1818-1818-000000000002', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010',
   'B18 closed', 'OTHER', 'MEDIUM', 'CLOSED', 'B18 fixture ticket'),
  ('18181818-1818-1818-1818-000000000003', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010',
   'B18 resolved', 'OTHER', 'MEDIUM', 'RESOLVED', 'B18 fixture ticket'),
  ('18181818-1818-1818-1818-000000000004', '22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000100',
   'B18 tenant B', 'OTHER', 'MEDIUM', 'OPEN', 'B18 fixture ticket');
INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message, created_at) VALUES
  ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', false, 'first',  now() - interval '4 minutes'),
  ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000001', false, 'support', now() - interval '3 minutes'),
  ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000001', true,  'secret note', now() - interval '2 minutes'),
  ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000014', false, 'colleague', now() - interval '1 minute');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')), 3,
  'B18: thread returns the public messages only (internal note hidden)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')
  WHERE message = 'first' AND author_kind = 'SELF' AND is_mine AND author_name = 'Admin A'), 1,
  'B18: own message labelled SELF with own name');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')
  WHERE message = 'support' AND author_kind = 'SUPPORT' AND NOT is_mine AND author_name = 'Hostylia support'), 1,
  'B18: Hostylia support reply is never named');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')
  WHERE message = 'colleague' AND author_kind = 'TENANT_ADMIN' AND author_name LIKE 'Admin A (second)%'), 1,
  'B18: a same-tenant colleague is named');
SELECT pg_temp.assert_eq((SELECT count(*) FROM (
  SELECT message, row_number() OVER () AS rn FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')) s
  WHERE (rn = 1 AND message = 'first') OR (rn = 3 AND message = 'colleague')), 2,
  'B18: thread is oldest first');

-- Reply: tenant from the ticket, author = caller, trimmed, never internal.
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_add_support_ticket_reply(
  '18181818-1818-1818-1818-000000000001', E'  \u00a0still broken\n ') r
  WHERE r.tenant_id = '11111111-1111-1111-1111-111111111111' AND r.author_id = '00000000-0000-0000-0000-000000000010'
    AND r.is_internal_note = false AND r.message = 'still broken'), 1,
  'B18: hostel admin replies (tenant from ticket, own author, trimmed, public)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.support_ticket_messages
  WHERE ticket_id = '18181818-1818-1818-1818-000000000001' AND message = 'still broken'), 1,
  'B18: reply is readable through RLS');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_add_support_ticket_reply(
  '18181818-1818-1818-1818-000000000003', 'still not fixed') r), 1,
  'B18: a RESOLVED ticket can still be replied to');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000002', 'hello')$sql$,
  'TICKET_CLOSED', 'B18: a CLOSED ticket rejects replies');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', E' \u3000\n ')$sql$,
  'MESSAGE_INVALID', 'B18: whitespace-only message rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', NULL)$sql$,
  'MESSAGE_INVALID', 'B18: null message rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', repeat('x', 5001))$sql$,
  'MESSAGE_INVALID', 'B18: message over 5000 characters rejected');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_add_support_ticket_reply(
  '18181818-1818-1818-1818-000000000001', repeat('x', 5000)) r), 1,
  'B18: a 5000-character message is accepted');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply(gen_random_uuid(), 'hello')$sql$,
  'TICKET_NOT_FOUND', 'B18: unknown ticket');
SELECT pg_temp.assert_hint($sql$SELECT count(*) FROM public.fn_support_ticket_thread(gen_random_uuid())$sql$,
  'TICKET_NOT_FOUND', 'B18: unknown ticket thread');
-- Cross-tenant: Admin A cannot reply to or read Tenant B's ticket.
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000004', 'hello')$sql$,
  'TICKET_FORBIDDEN', 'B18: cross-tenant reply forbidden');
SELECT pg_temp.assert_hint($sql$SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000004')$sql$,
  'TICKET_FORBIDDEN', 'B18: cross-tenant thread forbidden');
-- Policy tightening: a message carrying the caller's tenant_id cannot be attached to another
-- tenant's ticket. The same-tenant direct insert (the current web path) still works.
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000004', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', false, 'x')$sql$,
  '42501', 'B18: own tenant_id on another tenant''s ticket denied');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', false, 'direct')$sql$), 1,
  'B18: same-tenant direct insert still allowed (web path)');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', true, 'x')$sql$,
  '42501', 'B18: hostel admin still cannot write an internal note');
RESET ROLE;

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000001', '22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000100', false, 'x')$sql$,
  '42501', 'B18: Admin B cannot attach a Tenant B row to Tenant A''s ticket');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000004')), 0,
  'B18: Admin B reads own (empty) thread');
RESET ROLE;

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000001', '22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000001', false, 'x')$sql$,
  '42501', 'B18: Super Admin cannot mismatch ticket and tenant');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES ('18181818-1818-1818-1818-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000001', true, 'note')$sql$), 1,
  'B18: Super Admin internal note on a matching tenant still allowed');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', 'hello')$sql$,
  'TICKET_FORBIDDEN', 'B18: the RPC is the Hostel Admin path only (Super Admin uses the web)');
RESET ROLE;

-- Other roles of the same tenant.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- WARDEN Tenant A
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', 'hello')$sql$,
  'TICKET_FORBIDDEN', 'B18: warden cannot reply');
SELECT pg_temp.assert_hint($sql$SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')$sql$,
  'TICKET_FORBIDDEN', 'B18: warden cannot read the thread');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- STUDENT Tenant A
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', 'hello')$sql$,
  'TICKET_FORBIDDEN', 'B18: student cannot reply');
RESET ROLE;

-- Revoked Hostel Admin loses access.
UPDATE public.role_assignments SET is_active = false
 WHERE user_id = '00000000-0000-0000-0000-000000000014' AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000014');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', 'hello')$sql$,
  'TICKET_FORBIDDEN', 'B18: revoked hostel admin cannot reply');
SELECT pg_temp.assert_hint($sql$SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')$sql$,
  'TICKET_FORBIDDEN', 'B18: revoked hostel admin cannot read the thread');
RESET ROLE;
-- ...but a revoked colleague's old messages are still named for the remaining admin.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')
  WHERE message = 'colleague' AND author_kind = 'TENANT_ADMIN'), 1,
  'B18: a former colleague is still labelled TENANT_ADMIN');
RESET ROLE;

SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_add_support_ticket_reply('18181818-1818-1818-1818-000000000001', 'hello')$sql$,
  '42501', 'B18: anon cannot call the reply RPC');
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.fn_support_ticket_thread('18181818-1818-1818-1818-000000000001')$sql$,
  '42501', 'B18: anon cannot call the thread RPC');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — Mobile v2 review fixes (B0, S4 helpers, B7, B8)
--   20261208090000_backend_capabilities.sql, 20261208090050_s4_activate_invites_lockdown.sql,
--   20261208091000_notice_publish_now.sql, 20261208091100_chat_message_notifications.sql
-- =============================================================================

-- ---------- B0: capability table is world-readable, migration-written only ----
BEGIN;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key IN ('B0','B1','B7','B8','S4')), 5,
  'B0: anon reads the capability set');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.backend_capabilities (key) VALUES ('ZZ')$sql$,
  '42501', 'B0: anon cannot add a capability');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'B0'), 1,
  'B0: authenticated reads the capability set');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.backend_capabilities (key) VALUES ('ZZ')$sql$,
  '42501', 'B0: authenticated cannot add a capability');
SELECT pg_temp.assert_sqlstate($sql$DELETE FROM public.backend_capabilities WHERE key = 'B1'$sql$,
  '42501', 'B0: authenticated cannot remove a capability');
RESET ROLE;
ROLLBACK;

-- ---------- S4: role helpers ignore revoked assignments ------------------------
BEGIN;
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000010' AND role = 'HOSTEL_ADMIN';
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assert_eq(public.is_hostel_admin('00000000-0000-0000-0000-000000000010',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::int, 0,
  'S4: a revoked hostel admin assignment (is_active still true) grants nothing');
SELECT pg_temp.assert_eq(public.is_hostel_admin('00000000-0000-0000-0000-000000000014',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::int, 1,
  'S4: an unrevoked hostel admin is unaffected');
SELECT pg_temp.assert_eq(public.warden_can_write_scope('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001', '11111111-1111-1111-1111-11111111b001')::int, 0,
  'S4: a revoked warden assignment (is_active still true) grants no write scope');
ROLLBACK;

-- ---------- B7: fn_publish_notice_now / fn_fanout_notice ----------------------
BEGIN;
INSERT INTO public.notices (id, tenant_id, property_id, title, body, status, audience_type, publish_at)
VALUES
  ('11111111-1111-1111-1111-1111111b7001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   'Water cut','Tonight 10-11 PM','SCHEDULED','WARDENS', now() - interval '1 minute'),
  ('11111111-1111-1111-1111-1111111b7002','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   'Later','Tomorrow','SCHEDULED','WARDENS', now() + interval '1 day');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A: service-role only RPCs
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_publish_notice_now('11111111-1111-1111-1111-1111111b7001')$sql$,
  '42501', 'B7: authenticated cannot call fn_publish_notice_now');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_fanout_notice('11111111-1111-1111-1111-1111111b7001')$sql$,
  '42501', 'B7: authenticated cannot call fn_fanout_notice');
RESET ROLE;
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_publish_notice_now('11111111-1111-1111-1111-1111111b7001');
  PERFORM pg_temp.assert_eq((r->>'published' = 'true' AND r->>'status' = 'PUBLISHED')::int, 1,
    'B7: a due SCHEDULED notice is published now');
  PERFORM pg_temp.assert_ge((r->>'in_app')::bigint, 2, 'B7: both A1 wardens get an in-app row');
  r := public.fn_publish_notice_now('11111111-1111-1111-1111-1111111b7001');
  PERFORM pg_temp.assert_eq((r->>'published' = 'false')::int, 1, 'B7: publishing again is a no-op');
  r := public.fn_publish_notice_now('11111111-1111-1111-1111-1111111b7002');
  PERFORM pg_temp.assert_eq((r->>'published' = 'false' AND r->>'status' = 'SCHEDULED')::int, 1,
    'B7: a notice scheduled for later is not published early');
END $$;
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'notice:11111111-1111-1111-1111-1111111b7001:%'
    AND payload->>'notice_id' = '11111111-1111-1111-1111-1111111b7001'
    AND payload->>'audience' = 'WARDEN' AND payload->>'audience_type' = 'WARDENS'
    AND payload ? 'priority' AND payload ? 'category'), 2,
  'B7: NOTICE_BROADCAST payload carries notice_id, audience, audience_type, priority, category');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'notice:11111111-1111-1111-1111-1111111b7001:%'
    AND recipient_user_id IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000040')), 0,
  'B7: a WARDENS notice tells no student or parent');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices
  WHERE id = '11111111-1111-1111-1111-1111111b7001' AND status = 'PUBLISHED' AND published_at IS NOT NULL), 1,
  'B7: the notice row is PUBLISHED');
-- Same client_request_id twice in one tenant is refused by the unique index.
UPDATE public.notices SET client_request_id = '11111111-1111-1111-1111-1111111b7a01'
 WHERE id = '11111111-1111-1111-1111-1111111b7001';
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.notices SET client_request_id = '11111111-1111-1111-1111-1111111b7a01'
  WHERE id = '11111111-1111-1111-1111-1111111b7002'$sql$, '23505', 'B7: client_request_id is unique per tenant');
ROLLBACK;

-- ---------- B8: chat message -> in-app notification for the other participants --
BEGIN;
INSERT INTO public.conversations (id, tenant_id, property_id, conversation_type, student_id, subject, created_by)
VALUES ('11111111-1111-1111-1111-1111111b8001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        'PARENT_WARDEN','11111111-1111-1111-1111-111111110001','Chat about Student 01','00000000-0000-0000-0000-000000000040');
INSERT INTO public.conversation_participants (tenant_id, conversation_id, user_id, participant_role, left_at)
VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000040','PARENT', NULL),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000011','WARDEN', NULL),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000012','WARDEN', now()),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000010','HOSTEL_ADMIN', NULL);
INSERT INTO public.messages (id, tenant_id, property_id, conversation_id, sender_user_id, message_type, body)
VALUES ('11111111-1111-1111-1111-1111111b8101','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000040','TEXT','Is the water back on?');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111b8101:00000000-0000-0000-0000-000000000011'
    AND event_type = 'CHAT_MESSAGE' AND payload->>'audience' = 'WARDEN'
    AND payload->>'conversation_id' = '11111111-1111-1111-1111-1111111b8001'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'
    AND payload->>'body' = 'Is the water back on?'), 1, 'B8: the warden participant is notified');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111b8101:00000000-0000-0000-0000-000000000010'
    AND payload->>'audience' = 'ADMIN'), 1, 'B8: a hostel admin participant is notified with audience ADMIN');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111b8101:00000000-0000-0000-0000-000000000040'), 0,
  'B8: the sender gets no notification');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111b8101:00000000-0000-0000-0000-000000000012'), 0,
  'B8: a participant who left gets no notification');
-- Warden reply -> parent row, staff-suffixed title.
INSERT INTO public.messages (id, tenant_id, property_id, conversation_id, sender_user_id, message_type, body)
VALUES ('11111111-1111-1111-1111-1111111b8102','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-1111111b8001','00000000-0000-0000-0000-000000000011','TEXT','Yes, since 9 PM.');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111b8102:00000000-0000-0000-0000-000000000040'
    AND payload->>'audience' = 'PARENT' AND payload->>'title' LIKE '% (Warden)'), 1,
  'B8: the parent is notified of the warden reply (title marks the warden)');
ROLLBACK;

-- =============================================================================
-- SECTION — Phase 6 push role mapping (contract section 1.5)
--   20261208091900_push_role_mapping_payloads.sql (FEE_REMINDER payload + parent portal gate,
--   web NOTICE_BROADCAST link trigger), amended 20261208091000 (B7 parent rows: student_id, guardian
--   account flag) and 20261208091100 (B8 stale participants). Notifications are counted as the superuser.
-- =============================================================================

-- ---------- FEE_REMINDER: push-ready payloads for student and portal-enabled parent ----------
BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-1111111c6001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','INV-P6-0001', current_date - 10, current_date, 'ISSUED', 150000, 150000, 0, 150000);
SELECT public.fn_send_fee_reminders();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'fee:11111111-1111-1111-1111-1111111c6001:student:DUE'
    AND recipient_user_id = '00000000-0000-0000-0000-000000000020'
    AND payload->>'audience' = 'STUDENT'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'
    AND payload->>'invoice_id' = '11111111-1111-1111-1111-1111111c6001'
    AND payload->>'title' = 'Fee due today'
    AND payload->>'body' LIKE 'Invoice INV-P6-0001 · ₹1500 · due %'), 1,
  'P6: student FEE_REMINDER carries title, body, audience STUDENT, invoice_id and student_id');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'fee:11111111-1111-1111-1111-1111111c6001:parent:00000000-0000-0000-0000-000000000040:DUE'
    AND payload->>'audience' = 'PARENT'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'
    AND payload->>'title' = 'Student 01: fee due today'), 1,
  'P6: paying, portal-enabled parent FEE_REMINDER carries audience PARENT and the child''s student_id');
-- Re-running the same day adds nothing (same idempotency keys as before the change).
SELECT public.fn_send_fee_reminders();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'fee:11111111-1111-1111-1111-1111111c6001:%' AND channel = 'IN_APP'), 2,
  'P6: fee reminders stay idempotent per invoice, recipient and stage');
ROLLBACK;

BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-1111111c6001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','INV-P6-0001', current_date - 10, current_date, 'ISSUED', 150000, 150000, 0, 150000);
UPDATE public.student_guardians SET portal_access_enabled = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT public.fn_send_fee_reminders();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'fee:11111111-1111-1111-1111-1111111c6001:parent:%'), 0,
  'P6: link with portal_access_enabled=false -> no parent in-app fee reminder (so no push)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'fee:11111111-1111-1111-1111-1111111c6001:student:DUE'), 1,
  'P6: the student is still reminded');
ROLLBACK;

BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-1111111c6001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','INV-P6-0001', current_date - 10, current_date, 'ISSUED', 150000, 150000, 0, 150000);
UPDATE public.guardians SET portal_access_enabled = false WHERE id = '11111111-1111-1111-1111-11111111d001';
SELECT public.fn_send_fee_reminders();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'fee:11111111-1111-1111-1111-1111111c6001:parent:%'), 0,
  'P6: guardian account with portal_access_enabled=false -> no parent in-app fee reminder');
ROLLBACK;

BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-1111111c6001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111111100a1','INV-P6-0001', current_date - 10, current_date, 'ISSUED', 150000, 150000, 0, 150000);
UPDATE public.student_guardians SET unlinked_at = now()
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT public.fn_send_fee_reminders();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'fee:11111111-1111-1111-1111-1111111c6001:parent:%'), 0,
  'P6: unlinked guardian -> no parent fee reminder');
ROLLBACK;

-- ---------- B7 amended: parent notice rows carry student_id; guardian account flag gates the IN_APP row ----------
BEGIN;
INSERT INTO public.notices (id, tenant_id, property_id, title, body, status, audience_type, publish_at)
VALUES ('11111111-1111-1111-1111-1111111c6101','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        'Parents meeting','Sunday 11 AM','SCHEDULED','PARENTS', now() - interval '1 minute');
UPDATE public.guardians SET portal_access_enabled = false WHERE id = '11111111-1111-1111-1111-11111111d002';
SELECT public.fn_publish_notice_now('11111111-1111-1111-1111-1111111c6101');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'notice:11111111-1111-1111-1111-1111111c6101:00000000-0000-0000-0000-000000000040'
    AND payload->>'audience' = 'PARENT'
    AND payload->>'notice_id' = '11111111-1111-1111-1111-1111111c6101'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'), 1,
  'P6/B7: a linked parent''s notice row carries notice_id, audience PARENT and the child''s student_id');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'notice:11111111-1111-1111-1111-1111111c6101:00000000-0000-0000-0000-000000000041'), 0,
  'P6/B7: a guardian whose account portal access is off gets no in-app row (so no push)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'notice:11111111-1111-1111-1111-1111111c6101:%'
    AND recipient_user_id IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000011')), 0,
  'P6/B7: a PARENTS notice tells no student or warden');
ROLLBACK;

-- ---------- Web publish path: NOTICE_BROADCAST rows are linked to their notice ----------
BEGIN;
INSERT INTO public.notifications (tenant_id, property_id, recipient_user_id, event_type, channel, template_key, payload, status, idempotency_key)
VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','00000000-0000-0000-0000-000000000020',
   'NOTICE_BROADCAST','IN_APP','notice_broadcast','{"title":"Water shutdown","body":"Maintenance 10-12"}','PENDING',
   'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000020:11111111-1111-1111-1111-111111118c01'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','00000000-0000-0000-0000-000000000040',
   'NOTICE_BROADCAST','IN_APP','notice_broadcast','{"title":"Water shutdown","body":"Maintenance 10-12"}','PENDING',
   'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000040:11111111-1111-1111-1111-111111118c01'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','00000000-0000-0000-0000-000000000011',
   'NOTICE_BROADCAST','IN_APP','notice_broadcast','{"title":"Water shutdown","body":"Maintenance 10-12"}','PENDING',
   'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000011:11111111-1111-1111-1111-111111118c01'),
  -- Tenant B row naming a tenant A notice: never linked.
  ('22222222-2222-2222-2222-222222222222',NULL,'00000000-0000-0000-0000-000000000101',
   'NOTICE_BROADCAST','IN_APP','notice_broadcast','{"title":"x","body":"y"}','PENDING',
   'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000101:11111111-1111-1111-1111-111111118c01'),
  -- Unknown reference: unchanged.
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','00000000-0000-0000-0000-000000000021',
   'NOTICE_BROADCAST','IN_APP','notice_broadcast','{"title":"x","body":"y"}','PENDING',
   'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000021:11111111-1111-1111-1111-1111111c6fff');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000020:%'
    AND payload->>'notice_id' = '11111111-1111-1111-1111-111111118c01'
    AND payload->>'audience' = 'STUDENT'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'
    AND payload->>'title' = 'Water shutdown'), 1,
  'P6: web notice row for a resident student gets notice_id, audience STUDENT, student_id (title kept)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000040:%'
    AND payload->>'notice_id' = '11111111-1111-1111-1111-111111118c01'
    AND payload->>'audience' = 'PARENT'
    AND payload->>'student_id' = '11111111-1111-1111-1111-111111110001'), 1,
  'P6: web notice row for a linked parent gets audience PARENT and the child''s student_id');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000011:%'
    AND payload->>'notice_id' = '11111111-1111-1111-1111-111111118c01'
    AND NOT (payload ? 'audience') AND NOT (payload ? 'student_id')), 1,
  'P6: web notice row for staff (ALL notice) gets notice_id only; the app keeps the active workspace');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000101:%'
    AND payload ? 'notice_id'), 0,
  'P6: a row of another tenant is never linked to this tenant''s notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key LIKE 'NOTICE_BROADCAST:IN_APP:notice_broadcast:00000000-0000-0000-0000-000000000021:%'
    AND payload = '{"title":"x","body":"y"}'::jsonb), 1,
  'P6: an unknown reference leaves the row unchanged');
ROLLBACK;

-- ---------- B8 amended: stale chat participants get no CHAT_MESSAGE ----------
BEGIN;
INSERT INTO public.conversations (id, tenant_id, property_id, conversation_type, student_id, subject, created_by)
VALUES ('11111111-1111-1111-1111-1111111c6201','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        'PARENT_WARDEN','11111111-1111-1111-1111-111111110001','Chat about Student 01','00000000-0000-0000-0000-000000000040');
INSERT INTO public.conversation_participants (tenant_id, conversation_id, user_id, participant_role, left_at)
VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111c6201','00000000-0000-0000-0000-000000000040','PARENT', NULL),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111c6201','00000000-0000-0000-0000-000000000011','WARDEN', NULL),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111c6201','00000000-0000-0000-0000-000000000012','WARDEN', NULL);
-- Parent unlinked and warden 012 revoked after joining.
UPDATE public.student_guardians SET unlinked_at = now()
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000012' AND role = 'WARDEN';
INSERT INTO public.messages (id, tenant_id, property_id, conversation_id, sender_user_id, message_type, body)
VALUES ('11111111-1111-1111-1111-1111111c6301','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-1111111c6201','00000000-0000-0000-0000-000000000011','TEXT','Please call the office.');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111c6301:00000000-0000-0000-0000-000000000040'), 0,
  'P6/B8: an unlinked parent participant is not notified (no push)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111c6301:00000000-0000-0000-0000-000000000012'), 0,
  'P6/B8: a revoked warden participant is not notified');
ROLLBACK;

BEGIN;
INSERT INTO public.conversations (id, tenant_id, property_id, conversation_type, student_id, subject, created_by)
VALUES ('11111111-1111-1111-1111-1111111c6202','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        'PARENT_WARDEN','11111111-1111-1111-1111-111111110001','Chat about Student 01','00000000-0000-0000-0000-000000000040');
INSERT INTO public.conversation_participants (tenant_id, conversation_id, user_id, participant_role, left_at)
VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111c6202','00000000-0000-0000-0000-000000000040','PARENT', NULL),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111111c6202','00000000-0000-0000-0000-000000000011','WARDEN', NULL);
UPDATE public.guardians SET portal_access_enabled = false WHERE id = '11111111-1111-1111-1111-11111111d001';
INSERT INTO public.messages (id, tenant_id, property_id, conversation_id, sender_user_id, message_type, body)
VALUES ('11111111-1111-1111-1111-1111111c6302','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-1111111c6202','00000000-0000-0000-0000-000000000011','TEXT','Noted.');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE idempotency_key = 'chat_message:11111111-1111-1111-1111-1111111c6302:00000000-0000-0000-0000-000000000040'), 0,
  'P6/B8: a parent whose account portal access is off is not notified');
ROLLBACK;

-- =============================================================================
-- SECTION — Phase 7 negative coverage for the v2 RPCs (QA finding BWR-3)
--   B21 fn_approve_refund, B2 fn_decide_gate_pass, B3 fn_scan_gate_pass, B12 fn_record_cash_payment,
--   B5 fn_post_login_link ('membership_blocked'), B10 fn_discard_own_failed_complaint (parent link).
-- Covers what CLAUDE.md asks for and the sections above lacked: cross-tenant, wrong-property and
-- revoked callers, and relationship-gated (unlinked / portal-off) parents. Reuses pg_temp.assert_hint,
-- pg_temp.issue_test_qr, pg_temp.b_rpc_users (..0b11 WARDEN A1 no block, ..0b22 HOSTEL_ADMIN of A2
-- only, ..0b23 WARDEN A2 no block), pg_temp.post_login_fixtures and pg_temp.assume_service from the
-- sections above. Revocation is written the way revokeStaff does it: is_active=false + revoked_at.
-- Every block is rolled back.
-- =============================================================================

-- ---------- B21: refund deciders outside the refund's scope -------------------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN Tenant B
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Cross-tenant approval')$sql$,
  'REFUND_FORBIDDEN', 'P7/B21: a cross-tenant admin cannot decide a refund');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b22'); -- HOSTEL_ADMIN of property A2 only; cf01 is A1
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Other-property approval')$sql$,
  'REFUND_FORBIDDEN', 'P7/B21: an admin of another property cannot decide a refund');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','REJECTED','Other-property rejection')$sql$,
  'REFUND_FORBIDDEN', 'P7/B21: an admin of another property cannot reject a refund either');
RESET ROLE;
-- S4 hardening: revoked_at alone (is_active still true) already disqualifies the admin.
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000010' AND tenant_id = '11111111-1111-1111-1111-111111111111'
   AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Revoked admin approval')$sql$,
  'REFUND_FORBIDDEN', 'P7/B21: an admin row with revoked_at set cannot decide');
RESET ROLE;
UPDATE public.role_assignments SET is_active = false
 WHERE user_id = '00000000-0000-0000-0000-000000000010' AND tenant_id = '11111111-1111-1111-1111-111111111111'
   AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','REJECTED','Revoked admin rejection')$sql$,
  'REFUND_FORBIDDEN', 'P7/B21: a revoked (inactive) admin cannot decide');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.refunds
  WHERE id='11111111-1111-1111-1111-11111111cf01' AND status='PENDING_APPROVAL' AND approved_by IS NULL
    AND decision_reason IS NULL), 1, 'P7/B21: refused deciders left the refund pending and undecided');
-- Positive control: the other tenant-wide admin (..014) still decides, so the fixture is sound.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000014');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01','APPROVED','Second admin approves')
    WHERE status='APPROVED' AND approved_by='00000000-0000-0000-0000-000000000014'),
  1, 'P7/B21: an active in-scope admin still decides');
ROLLBACK;

-- ---------- B2 / B3: revoked warden -------------------------------------------
BEGIN;
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da03', '0003');
-- Before revocation the warden scans da03 OUT once (the replay below must not return it).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-p701') AS r) x
    WHERE r->>'status'='ACTIVE' AND (r->>'replayed')::boolean = false),
  1, 'P7/B3: warden scans OUT before revocation');
RESET ROLE;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- revoked
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','APPROVED',NULL)$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B2: a revoked warden cannot approve (pass not visible)');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da01','REJECTED','Revoked warden')$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B2: a revoked warden cannot reject');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','IN','rls-scan-key-p702')$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B3: a revoked warden cannot scan');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','rls-gate-token-0003','OUT','rls-scan-key-p701')$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B3: a revoked warden replaying an earlier key gets nothing back');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id='11111111-1111-1111-1111-11111111da01' AND status='PENDING_WARDEN'), 1,
  'P7/B2: the revoked warden left da01 pending');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_approvals
  WHERE gate_pass_id='11111111-1111-1111-1111-11111111da01'), 0, 'P7/B2: no approval row written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id='11111111-1111-1111-1111-11111111da03'), 1, 'P7/B3: only the pre-revocation scan exists');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id='11111111-1111-1111-1111-11111111da03' AND status='ACTIVE'), 1, 'P7/B3: da03 still out (no IN recorded)');
ROLLBACK;

-- ---------- B2 / B3: pass in another property ---------------------------------
-- da11 = Student 09 (property A2, no block) PENDING_WARDEN; da12 = Student 10 (A2) APPROVED with a QR.
BEGIN;
SELECT pg_temp.b_rpc_users();
INSERT INTO public.gate_passes (id, tenant_id, property_id, block_id, student_id, pass_number, reason, destination, out_at,
                                expected_in_at, status, requires_parent_approval, created_by)
VALUES
  ('11111111-1111-1111-1111-11111111da11','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',NULL,
   '11111111-1111-1111-1111-111111110009','GP-P7-0011','Doctor visit','Clinic', now()+interval '1 hour', now()+interval '4 hours',
   'PENDING_WARDEN', false, '00000000-0000-0000-0000-000000000028'),
  ('11111111-1111-1111-1111-11111111da12','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',NULL,
   '11111111-1111-1111-1111-11111111000a','GP-P7-0012','Shopping','Mall', now()-interval '1 hour', now()+interval '4 hours',
   'APPROVED', false, '00000000-0000-0000-0000-000000000029');
SELECT pg_temp.issue_test_qr('11111111-1111-1111-1111-11111111da12', 'p712');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A of property A1
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da11','APPROVED',NULL)$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B2: a warden of property A1 cannot decide an A2 pass');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da12','rls-gate-token-p712','OUT','rls-scan-key-p711')$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B3: a warden of property A1 cannot scan an A2 pass');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b11'); -- Warden of property A1, whole property
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da11','APPROVED',NULL)$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B2: a property-wide A1 warden cannot decide an A2 pass');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da12','rls-gate-token-p712','OUT','rls-scan-key-p712')$sql$,
  'GATE_PASS_NOT_FOUND', 'P7/B3: a property-wide A1 warden cannot scan an A2 pass');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE (id='11111111-1111-1111-1111-11111111da11' AND status='PENDING_WARDEN')
     OR (id='11111111-1111-1111-1111-11111111da12' AND status='APPROVED')), 2,
  'P7/B2+B3: wrong-property callers changed nothing');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id IN ('11111111-1111-1111-1111-11111111da11','11111111-1111-1111-1111-11111111da12')), 0,
  'P7/B3: wrong-property scans recorded nothing');
-- Positive control: the A2 warden decides and scans the same passes.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b23'); -- Warden of property A2
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.fn_decide_gate_pass('11111111-1111-1111-1111-11111111da11','APPROVED',NULL)
    WHERE status='APPROVED'), 1, 'P7/B2: the A2 warden decides the A2 pass');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da12','rls-gate-token-p712','OUT','rls-scan-key-p713') AS r) x
    WHERE r->>'status'='ACTIVE'), 1, 'P7/B3: the A2 warden scans the A2 pass');
ROLLBACK;

-- ---------- B5: fn_post_login_link refuses a SUSPENDED / REVOKED membership ----------
BEGIN;
SELECT pg_temp.post_login_fixtures();
INSERT INTO public.tenant_memberships (tenant_id, user_id, status)
VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000005a3','SUSPENDED')
ON CONFLICT (tenant_id, user_id) DO UPDATE SET status = 'SUSPENDED';
SELECT pg_temp.assume_service();
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 0, 'P7/B5: SUSPENDED membership links no student');
  PERFORM pg_temp.assert_eq((r->>'student_link_reason' = 'membership_blocked')::int, 1,
    'P7/B5: SUSPENDED membership -> reason membership_blocked');
END $$;
RESET ROLE;
UPDATE public.tenant_memberships SET status = 'REVOKED', revoked_at = now()
 WHERE tenant_id = '11111111-1111-1111-1111-111111111111' AND user_id = '00000000-0000-0000-0000-0000000005a3';
SELECT pg_temp.assume_service();
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000005a3');
  PERFORM pg_temp.assert_eq((r->>'students_linked')::bigint, 0, 'P7/B5: REVOKED membership links no student');
  PERFORM pg_temp.assert_eq((r->>'student_link_reason' = 'membership_blocked')::int, 1,
    'P7/B5: REVOKED membership -> reason membership_blocked');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE id='11111111-1111-1111-1111-1111111105a3' AND profile_id IS NULL), 1,
  'P7/B5: the student row stays unlinked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenant_memberships
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-0000000005a3'
    AND status='REVOKED'), 1, 'P7/B5: the blocked membership is not reactivated');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id='00000000-0000-0000-0000-0000000005a3' AND role='STUDENT'), 0,
  'P7/B5: no STUDENT role granted');
ROLLBACK;

-- ---------- B10: a parent who lost the link cannot discard a complaint they raised ----------
-- cb16 = fresh complaint for Student 01 raised by Parent 01 (..040, guardian d001). Each case in its
-- own transaction; the linked-parent success path is covered in the B10 block above.
CREATE OR REPLACE FUNCTION pg_temp.p7_parent_complaint() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title,
                                 description, status, sla_due_at, created_by, created_at)
  VALUES ('11111111-1111-1111-1111-11111111cb16','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
          '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001',
          (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001'
             AND deleted_at IS NULL ORDER BY name LIMIT 1),
          'C-P7-0016','P7 parent complaint','Photo upload failed','OPEN', now() + interval '1 day',
          '00000000-0000-0000-0000-000000000040', now());
END $$;

BEGIN;
SELECT pg_temp.p7_parent_complaint();
UPDATE public.student_guardians SET unlinked_at = now()
 WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb16')$sql$,
  'COMPLAINT_FORBIDDEN', 'P7/B10: an unlinked parent cannot discard the complaint they raised');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id='11111111-1111-1111-1111-11111111cb16' AND deleted_at IS NULL), 1, 'P7/B10: complaint kept (unlinked parent)');
ROLLBACK;

BEGIN;
SELECT pg_temp.p7_parent_complaint();
UPDATE public.student_guardians SET portal_access_enabled = false
 WHERE student_id='11111111-1111-1111-1111-111111110001' AND guardian_id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb16')$sql$,
  'COMPLAINT_FORBIDDEN', 'P7/B10: link portal access off -> the parent cannot discard');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id='11111111-1111-1111-1111-11111111cb16' AND deleted_at IS NULL), 1, 'P7/B10: complaint kept (link portal off)');
ROLLBACK;

BEGIN;
SELECT pg_temp.p7_parent_complaint();
UPDATE public.guardians SET portal_access_enabled = false WHERE id='11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_discard_own_failed_complaint('11111111-1111-1111-1111-11111111cb16')$sql$,
  'COMPLAINT_FORBIDDEN', 'P7/B10: guardian account portal access off -> the parent cannot discard');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id='11111111-1111-1111-1111-11111111cb16' AND deleted_at IS NULL), 1, 'P7/B10: complaint kept (account portal off)');
ROLLBACK;

-- =============================================================================
-- SECTION — D-ADMIN-GATE / B23: notification preferences + admin gate alerts
--   20261208092000_notification_preferences_and_gate_escalation.sql
-- Fixtures: admins ..010 / ..014 (tenant A, tenant-wide), wardens ..011 (A1 block A) / ..012 (A1 block B),
-- pg_temp.b_rpc_users(): ..b11 WARDEN A1 whole property, ..b22 HOSTEL_ADMIN of A2 only, ..b23 WARDEN A2.
-- Student 01 (..0001, A1 block A, profile ..020), Student 09 (..0009, A2, no block). Tenant B admin ..100.
-- Notifications, ledger rows and jobs are counted as the superuser. Every block is rolled back.
-- =============================================================================
CREATE OR REPLACE FUNCTION pg_temp.b23_pass(_id uuid, _property uuid, _block uuid, _student uuid,
                                            _created_ago interval, _out_in interval, _back_in interval,
                                            _status text DEFAULT 'PENDING_WARDEN') RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.gate_passes (id, tenant_id, property_id, block_id, student_id, pass_number, reason, destination,
                                  out_at, expected_in_at, status, requires_parent_approval, created_at)
  VALUES (_id, '11111111-1111-1111-1111-111111111111', _property, _block, _student,
          'GP-B23-' || right(_id::text, 4), 'B23 test', 'Market', now() + _out_in, now() + _back_in, _status, false,
          now() - _created_ago);
$$;

CREATE OR REPLACE FUNCTION pg_temp.b23_count(_event text, _ref uuid, _user uuid) RETURNS bigint
LANGUAGE sql AS $$
  SELECT count(*) FROM public.notifications n
   WHERE n.event_type = _event AND n.recipient_user_id = _user
     AND (n.payload ->> 'gate_pass_id' = _ref::text OR n.payload ->> 'gate_event_id' = _ref::text);
$$;

-- ---------- B23: notification_preferences is self-only; writes only via the validating RPC ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_update_notification_preferences('11111111-1111-1111-1111-111111111111', true, true,
         ARRAY['chat', 'fees', 'fees']);
  PERFORM pg_temp.assert_eq((r->>'can_opt_in_gate_alerts' = 'true' AND r->>'gate_pass_requests_all' = 'true'
    AND r->>'late_returns_all' = 'true' AND r->'push_muted_categories' = '["fees","chat"]'::jsonb)::int, 1,
    'B23: admin opts into gate alerts; mutes are de-duplicated and stored in canonical order');
  r := public.fn_get_notification_preferences(NULL);
  PERFORM pg_temp.assert_eq((r->>'tenant_id' = '11111111-1111-1111-1111-111111111111'
    AND r->'critical_event_types' ? 'GATE_PASS_ESCALATED' AND jsonb_array_length(r->'push_categories') = 6)::int, 1,
    'B23: NULL tenant resolves the caller''s workspace; critical list and categories returned');
  r := public.fn_update_notification_preferences('11111111-1111-1111-1111-111111111111', NULL, false, NULL);
  PERFORM pg_temp.assert_eq((r->>'gate_pass_requests_all' = 'true' AND r->>'late_returns_all' = 'false'
    AND r->'push_muted_categories' = '["fees","chat"]'::jsonb)::int, 1, 'B23: NULL arguments leave settings unchanged');
END $$;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notification_preferences), 1, 'B23: admin reads exactly own row');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_update_notification_preferences(NULL, NULL, NULL, ARRAY['sms'])$sql$,
  'PREFS_CATEGORY_INVALID', 'B23: unknown push category rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_update_notification_preferences(NULL, NULL, NULL, ARRAY[NULL::text])$sql$,
  'PREFS_CATEGORY_INVALID', 'B23: null push category rejected');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_get_notification_preferences('22222222-2222-2222-2222-222222222222')$sql$,
  'PREFS_TENANT_FORBIDDEN', 'B23: cross-tenant preferences read refused');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.notification_preferences (tenant_id, user_id)
  VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010')$sql$, '42501',
  'B23: direct insert denied');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.notification_preferences SET push_muted_categories = '{}'$sql$, '42501',
  'B23: direct update denied');
SELECT pg_temp.assert_sqlstate($sql$DELETE FROM public.notification_preferences$sql$, '42501', 'B23: direct delete denied');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000014'); -- other admin, same tenant
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notification_preferences), 0,
  'B23: same-tenant admin cannot read a colleague''s preferences');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$SELECT public.fn_update_notification_preferences(NULL, true, NULL, NULL)$sql$,
  'PREFS_OPT_IN_FORBIDDEN', 'B23: a student cannot opt into admin gate alerts');
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT public.fn_update_notification_preferences(NULL, false, NULL,
  ARRAY['notices']) AS r) x WHERE r->>'can_opt_in_gate_alerts' = 'false' AND r->'push_muted_categories' = '["notices"]'::jsonb), 1,
  'B23: a student mutes notice push (self-access)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notification_preferences
  WHERE user_id = '00000000-0000-0000-0000-000000000020'), 1, 'B23: student reads own row only');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (linked guardian)
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT public.fn_get_notification_preferences(NULL) AS r) x
  WHERE r->>'tenant_id' = '11111111-1111-1111-1111-111111111111' AND r->>'can_opt_in_gate_alerts' = 'false'), 1,
  'B23: a parent reads own defaults for the child''s tenant');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000101'); -- Student B01, tenant B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notification_preferences), 0, 'B23: cross-tenant user reads no rows');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_update_notification_preferences('11111111-1111-1111-1111-111111111111',
  NULL, NULL, ARRAY['fees'])$sql$, 'PREFS_TENANT_FORBIDDEN', 'B23: cannot write preferences into another tenant');

SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.notification_preferences$sql$, '42501',
  'B23: anon cannot read preferences');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_get_notification_preferences(NULL)$sql$, '42501',
  'B23: anon cannot call the preferences RPC');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'B23'), 1,
  'B23: capability key is published');
RESET ROLE;
ROLLBACK;

-- Revoked admin: cannot opt in, and a leftover stored opt-in is ignored by the recipients.
BEGIN;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000014' AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000014');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_update_notification_preferences('11111111-1111-1111-1111-111111111111',
  true, NULL, NULL)$sql$, '42501', 'B23: revoked admin cannot opt in');
RESET ROLE;
INSERT INTO public.notification_preferences (tenant_id, user_id, gate_pass_requests_all, late_returns_all)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000014', true, true);
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2301', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2301',
  '00000000-0000-0000-0000-000000000014'), 0, 'B23: revoked admin with a stored opt-in is not told');
ROLLBACK;

-- ---------- B23: GATE_PASS_REQUESTED -> wardens always; admins on fallback or opt-in ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
-- (a) A1 block A pass: wardens ..011 (block A) and ..b11 (whole property) can act -> admins not told.
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2311', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2311',
  '00000000-0000-0000-0000-000000000011'), 1, 'B23: block warden told (unchanged)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_REQUESTED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2311'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000014')), 0,
  'B23: with an acting warden, admins who did not opt in are not told');
-- (b) Admin ..010 opts in -> told about the next request, audience ADMIN, reason OPTED_IN; ..014 still not.
INSERT INTO public.notification_preferences (tenant_id, user_id, gate_pass_requests_all)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', true);
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2312', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_REQUESTED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2312'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000010'
  AND payload->>'audience' = 'ADMIN' AND payload->>'recipient_reason' = 'OPTED_IN'), 1, 'B23: opted-in admin told');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2312',
  '00000000-0000-0000-0000-000000000014'), 0, 'B23: admin without opt-in not told');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2312',
  '00000000-0000-0000-0000-000000000b22'), 0, 'B23: wrong-property admin (A2 only) not told');
-- (c) Fallback: ..b11 loses gate_passes_edit and the pass has no block, so the block-scoped wardens cannot
--     decide it either -> every admin covering A1 is told; the wardens still get their row.
UPDATE public.role_assignments SET permissions = '{"gate_passes_edit": false}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000b11';
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2313', '11111111-1111-1111-1111-11111111a001',
  NULL, '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_REQUESTED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2313'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000014')
  AND payload->>'audience' = 'ADMIN' AND payload->>'recipient_reason' = 'NO_ACTIVE_WARDEN'
  AND payload->>'title' = 'Gate pass needs your approval'), 2, 'B23: fallback tells every admin covering the property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_REQUESTED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2313' AND payload->>'audience' = 'WARDEN'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000012',
                            '00000000-0000-0000-0000-000000000b11')), 3, 'B23: wardens keep getting every request');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2313',
  '00000000-0000-0000-0000-000000000b22'), 0, 'B23: fallback skips the A2-only admin');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2313',
  '00000000-0000-0000-0000-000000000100'), 0, 'B23: fallback tells no other tenant''s admin');
-- (d) A user who is both warden and admin gets ONE row (the admin one while no warden can act).
INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, block_id, is_active)
VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000011','HOSTEL_ADMIN',
        '11111111-1111-1111-1111-11111111a001', NULL, true);
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2314', '11111111-1111-1111-1111-11111111a001',
  NULL, '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2314',
  '00000000-0000-0000-0000-000000000011'), 1, 'B23: warden + admin gets exactly one row');
-- (e) A suspended warden is not an actor: restore ..b11's permission, suspend the profile -> still fallback.
UPDATE public.role_assignments SET permissions = '{}'::jsonb WHERE user_id = '00000000-0000-0000-0000-000000000b11';
UPDATE public.profiles SET status = 'SUSPENDED' WHERE id = '00000000-0000-0000-0000-000000000b11';
DELETE FROM public.role_assignments WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2315', '11111111-1111-1111-1111-11111111a001',
  NULL, '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111b2315',
  '00000000-0000-0000-0000-000000000014'), 1, 'B23: a suspended warden does not count as able to act');
ROLLBACK;

-- ---------- B23: LATE_ENTRY -> wardens always; admins on fallback or opt-in ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
INSERT INTO public.notification_preferences (tenant_id, user_id, late_returns_all)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000014', true);
INSERT INTO public.gate_events (id, tenant_id, property_id, block_id, student_id, direction, is_late, recorded_by, idempotency_key)
VALUES ('11111111-1111-1111-1111-1111111b23e1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001','IN', true,
        '00000000-0000-0000-0000-000000000011','rls-b23-late-1');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111b23e1',
  '00000000-0000-0000-0000-000000000011'), 1, 'B23: block warden told about the late return (unchanged)');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111b23e1',
  '00000000-0000-0000-0000-000000000010'), 0, 'B23: admin without opt-in not told while a warden covers it');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'LATE_ENTRY'
  AND payload->>'gate_event_id' = '11111111-1111-1111-1111-1111111b23e1'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000014'
  AND payload->>'audience' = 'ADMIN' AND payload->>'recipient_reason' = 'OPTED_IN'), 1,
  'B23: admin who opted into every late return is told');
-- A2: warden ..b23 covers it -> the A2 admin is not told; revoke ..b23 -> fallback to A2 + tenant-wide admins.
INSERT INTO public.gate_events (id, tenant_id, property_id, block_id, student_id, direction, is_late, recorded_by, idempotency_key)
VALUES ('11111111-1111-1111-1111-1111111b23e2','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',
        NULL,'11111111-1111-1111-1111-111111110009','IN', true,'00000000-0000-0000-0000-000000000b23','rls-b23-late-2');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111b23e2',
  '00000000-0000-0000-0000-000000000b22'), 0, 'B23: A2 admin not told while the A2 warden can act');
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000b23';
INSERT INTO public.gate_events (id, tenant_id, property_id, block_id, student_id, direction, is_late, recorded_by, idempotency_key)
VALUES ('11111111-1111-1111-1111-1111111b23e3','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',
        NULL,'11111111-1111-1111-1111-111111110009','IN', true,'00000000-0000-0000-0000-000000000010','rls-b23-late-3');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'LATE_ENTRY'
  AND payload->>'gate_event_id' = '11111111-1111-1111-1111-1111111b23e3'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000b22','00000000-0000-0000-0000-000000000010',
                            '00000000-0000-0000-0000-000000000014')
  AND payload->>'audience' = 'ADMIN'), 3, 'B23: no acting warden -> every admin covering A2 is told');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111b23e3',
  '00000000-0000-0000-0000-000000000b23'), 0, 'B23: revoked warden not told');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111b23e3',
  '00000000-0000-0000-0000-000000000011'), 0, 'B23: wrong-property warden not told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'LATE_ENTRY'
  AND payload->>'gate_event_id' = '11111111-1111-1111-1111-1111111b23e3'
  AND tenant_id = '22222222-2222-2222-2222-222222222222'), 0, 'B23: no other tenant told');
ROLLBACK;

-- ---------- B23: escalation scan, ledger RLS, resolve, push mutes vs critical events ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
-- Admin ..010 has a device and mutes gate + fees push.
INSERT INTO public.device_push_tokens (user_id, tenant_id, expo_push_token, platform)
VALUES ('00000000-0000-0000-0000-000000000010', NULL, 'ExponentPushToken[b23-admin]', 'android');
INSERT INTO public.notification_preferences (tenant_id, user_id, push_muted_categories)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000010', ARRAY['gate', 'fees']);
UPDATE public.properties SET gate_pass_escalation_minutes = 60 WHERE id = '11111111-1111-1111-1111-11111111a002';
-- 21: 31 min old, leaves in 2 h -> due (30 min).        22: 5 min old, leaves in 3 h -> not yet.
-- 23: 11 min old, leaves in 5 min -> due (10 min lead).  24: APPROVED -> never.
-- 25: 4 days old -> too old.                             26: return time passed -> nothing to approve.
-- 27: A2 (threshold 60), 45 min old -> not yet.
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2321', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '31 minutes', interval '2 hours', interval '5 hours');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2322', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '5 minutes', interval '3 hours', interval '6 hours');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2323', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '11 minutes', interval '5 minutes', interval '4 hours');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2324', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '40 minutes', interval '2 hours', interval '5 hours', 'APPROVED');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2325', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '4 days', interval '2 hours', interval '5 hours');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2326', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '40 minutes', interval '-3 hours', interval '-1 minute');
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111b2327', '11111111-1111-1111-1111-11111111a002',
  NULL, '11111111-1111-1111-1111-111111110009', interval '45 minutes', interval '2 hours', interval '5 hours');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_scan_gate_pass_escalations()$sql$, '42501',
  'B23: authenticated cannot run the escalation scan');
RESET ROLE;
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_scan_gate_pass_escalations();
  PERFORM pg_temp.assert_eq((r->>'escalated')::bigint, 2, 'B23: exactly the two due passes are escalated');
  r := public.fn_scan_gate_pass_escalations();
  PERFORM pg_temp.assert_eq((r->>'escalated')::bigint + (r->>'notified')::bigint, 0,
    'B23: a second run escalates nothing (idempotent)');
END $$;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations
  WHERE gate_pass_id IN ('11111111-1111-1111-1111-1111111b2321','11111111-1111-1111-1111-1111111b2323')), 2,
  'B23: ledger rows for the escalated passes');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_ESCALATED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2321' AND payload->>'audience' = 'ADMIN'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000014')), 2,
  'B23: one GATE_PASS_ESCALATED per admin covering the property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_ESCALATED'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000b22','00000000-0000-0000-0000-000000000011',
                            '00000000-0000-0000-0000-000000000100')), 0,
  'B23: no escalation to a wrong-property admin, a warden or another tenant');
-- Push: GATE_PASS_ESCALATED is critical -> queued although ..010 muted 'gate'.
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs j JOIN public.notifications n
  ON j.idempotency_key = 'push:' || n.id::text
  WHERE n.event_type = 'GATE_PASS_ESCALATED' AND n.recipient_user_id = '00000000-0000-0000-0000-000000000010'
    AND n.payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2321'), 1,
  'B23: a critical event is pushed even when its category is muted');
SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', NULL,
  '00000000-0000-0000-0000-000000000010', 'FEE_REMINDER', 'fee_reminder_admin', '{"title":"t","body":"b"}', 'rls-b23-push-fee');
SELECT public.fn_enqueue_in_app_notification('11111111-1111-1111-1111-111111111111', NULL,
  '00000000-0000-0000-0000-000000000010', 'COMPLAINT_CREATED', 'complaint_created', '{"title":"t","body":"b"}', 'rls-b23-push-complaint');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs j JOIN public.notifications n
  ON j.idempotency_key = 'push:' || n.id::text WHERE n.idempotency_key = 'rls-b23-push-fee'), 0,
  'B23: a muted category is not pushed');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE idempotency_key = 'rls-b23-push-fee'), 1,
  'B23: ...but the in-app row is still written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs j JOIN public.notifications n
  ON j.idempotency_key = 'push:' || n.id::text WHERE n.idempotency_key = 'rls-b23-push-complaint'), 1,
  'B23: an unmuted category is pushed');
-- Ledger RLS: staff who can view the property's gate passes only.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- A1 warden
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations), 2, 'B23: A1 warden reads A1 escalations');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.gate_pass_escalations (gate_pass_id, tenant_id, property_id,
  threshold_minutes, waited_minutes) VALUES ('11111111-1111-1111-1111-1111111b2322','11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-11111111a001', 30, 0)$sql$, '42501', 'B23: staff cannot write the escalation ledger');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b23'); -- A2 warden
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations), 0, 'B23: wrong-property warden reads none');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (the pass owner)
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations), 0, 'B23: the student reads none');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations), 0, 'B23: cross-tenant admin reads none');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.gate_pass_escalations$sql$, '42501',
  'B23: anon cannot read the ledger');
RESET ROLE;
-- Deciding the pass resolves the escalation and clears the admins' unread rows.
UPDATE public.gate_passes SET status = 'APPROVED' WHERE id = '11111111-1111-1111-1111-1111111b2321';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations
  WHERE gate_pass_id = '11111111-1111-1111-1111-1111111b2321' AND resolved_at IS NOT NULL AND resolved_status = 'APPROVED'), 1,
  'B23: a decision resolves the escalation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_ESCALATED'
  AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111b2321' AND read_at IS NULL), 0,
  'B23: resolved escalation rows leave the bell');
ROLLBACK;

-- =============================================================================
-- SECTION — Collab follow-ups (B24, 20261208092100_collab_backend_followups.sql)
--   staff directory RPC, attendance day roster RPC, guardian_link_reviews (D-TAKEOVER) RLS + RPCs,
--   refund request idempotency, PAYMENT_RECEIVED recipients, complaint status audit, revoked recipients.
-- Uses pg_temp.b_rpc_users (..0b11 A1 warden, ..0b22 A2-only admin, ..0b23 A2 warden) and assert_hint.
-- =============================================================================

-- ---------- B24: fn_property_staff_directory ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- A1 block-A warden
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')
  WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN' AND is_current), 1,
  'B24: a warden reads the staff directory of own property (self listed)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')
  WHERE user_id = '00000000-0000-0000-0000-000000000b23'), 0, 'B24: an A2-only warden is not listed for A1');
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a002')$sql$,
  'STAFF_DIRECTORY_FORBIDDEN', 'B24: wrong-property warden cannot read A2 staff');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  'STAFF_DIRECTORY_FORBIDDEN', 'B24: a student cannot read staff names');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  'STAFF_DIRECTORY_FORBIDDEN', 'B24: a parent cannot read staff names');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  'STAFF_DIRECTORY_FORBIDDEN', 'B24: cross-tenant admin denied');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  '42501', 'B24: anon cannot call the staff directory');
RESET ROLE;
-- Revoked: the warden can no longer read it and drops out of the current list, but resolves as former.
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000012' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012');
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  'STAFF_DIRECTORY_FORBIDDEN', 'B24: revoked warden denied');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001')
  WHERE user_id = '00000000-0000-0000-0000-000000000012' AND is_current), 0, 'B24: revoked warden not in the current list');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_property_staff_directory('11111111-1111-1111-1111-11111111a001',
  ARRAY['00000000-0000-0000-0000-000000000012']::uuid[]) WHERE user_id = '00000000-0000-0000-0000-000000000012'
  AND NOT is_current), 1, 'B24: revoked warden still resolves as former staff for old assignments');
RESET ROLE;
ROLLBACK;

-- ---------- B24: fn_attendance_day_roster ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_ge((public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date)->>'total')::bigint,
  1, 'B24: admin reads the A1 day roster');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- A1 block-A warden
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 500, 0)->'rows') r
  WHERE r->>'block_id' IS DISTINCT FROM '11111111-1111-1111-1111-11111111b001'), 0,
  'B24: a block warden only gets rows of the block they may view');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b23'); -- A2 warden
SELECT pg_temp.assert_hint($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date)$sql$,
  'ATTENDANCE_FORBIDDEN', 'B24: wrong-property warden denied');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date)$sql$,
  'ATTENDANCE_FORBIDDEN', 'B24: a student cannot read the roster');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_hint($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date)$sql$,
  'ATTENDANCE_FORBIDDEN', 'B24: cross-tenant admin denied');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date)$sql$,
  '42501', 'B24: anon cannot call the roster');
RESET ROLE;
ROLLBACK;

-- ---------- B24: D-TAKEOVER (fn_post_login_link + guardian_link_reviews) ----------
BEGIN;
-- ..0c1 verifies Parent 01's number (guardian d001 is linked to ..040): never re-linked silently.
UPDATE public.guardians SET phone = '+919876500777' WHERE id = '11111111-1111-1111-1111-11111111d001';
INSERT INTO auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'b24.claimant@hostylia.test', '919876500777', now(), '{}');
SELECT pg_temp.assume_service();
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000000c1');
  PERFORM pg_temp.assert_eq((r->>'guardians_linked')::bigint, 0, 'B24: a guardian linked to another login is not re-linked');
  PERFORM pg_temp.assert_eq((r->>'guardian_reviews_opened')::bigint, 1, 'B24: a review is opened instead');
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000000c1');
  PERFORM pg_temp.assert_eq((r->>'guardian_reviews_opened')::bigint, 0, 'B24: a repeat login opens no second review');
  PERFORM pg_temp.assert_eq((r->>'guardian_review_pending')::boolean::int, 1, 'B24: the pending review is reported');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians
  WHERE id = '11111111-1111-1111-1111-11111111d001' AND profile_id = '00000000-0000-0000-0000-000000000040'), 1,
  'B24: the record still belongs to the original login');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'GUARDIAN_LINK_CONFLICT'
  AND entity_id = '11111111-1111-1111-1111-11111111d001'), 1, 'B24: the conflict is audited once');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications WHERE event_type = 'GUARDIAN_LINK_REVIEW'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000010' AND payload->>'audience' = 'ADMIN'), 1,
  'B24: the tenant admin is told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GUARDIAN_LINK_REVIEW'
  AND recipient_user_id IN ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000100',
                            '00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-0000000000c1')), 0,
  'B24: wardens, other tenants, the linked parent and the claimant are not told');
-- RLS: tenant admin reads; warden / parent / claimant / other tenant read nothing; nobody writes directly.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 1, 'B24: tenant admin reads the review');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.guardian_link_reviews SET status = 'DISMISSED'$sql$, '42501',
  'B24: no direct update of a review');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.guardian_link_reviews (tenant_id, guardian_id, linked_profile_id,
  claimant_user_id, claimant_phone) VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111d002',
  '00000000-0000-0000-0000-000000000041','00000000-0000-0000-0000-000000000010','1')$sql$, '42501',
  'B24: no direct insert of a review');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 0, 'B24: a warden reads no reviews');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_resolve_guardian_link_review((SELECT id FROM public.guardian_link_reviews LIMIT 1),
  'RELINK', 'looks fine')$sql$, 'REVIEW_NOT_FOUND', 'B24: a warden cannot resolve (cannot even see it)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 0, 'B24: the linked parent reads no reviews');
SELECT pg_temp.assume('00000000-0000-0000-0000-0000000000c1');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 0, 'B24: the claimant reads no reviews');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 0, 'B24: cross-tenant admin reads none');
RESET ROLE;
DO $$
DECLARE v_review uuid;
BEGIN
  SELECT id INTO v_review FROM public.guardian_link_reviews LIMIT 1;
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000011');
  PERFORM pg_temp.assert_hint(format($f$SELECT public.fn_resolve_guardian_link_review(%L, 'RELINK', 'looks fine')$f$, v_review),
    'REVIEW_FORBIDDEN', 'B24: a warden cannot resolve a review');
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000100');
  PERFORM pg_temp.assert_hint(format($f$SELECT public.fn_resolve_guardian_link_review(%L, 'RELINK', 'looks fine')$f$, v_review),
    'REVIEW_FORBIDDEN', 'B24: another tenant''s admin cannot resolve');
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000010');
  PERFORM pg_temp.assert_hint(format($f$SELECT public.fn_resolve_guardian_link_review(%L, 'RELINK', 'x')$f$, v_review),
    'REVIEW_REASON_REQUIRED', 'B24: a reason is required');
  PERFORM public.fn_resolve_guardian_link_review(v_review, 'RELINK', 'Parent changed number, confirmed by phone call');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians
  WHERE id = '11111111-1111-1111-1111-11111111d001' AND profile_id = '00000000-0000-0000-0000-0000000000c1'), 1,
  'B24: RELINK moves the record to the verified claimant');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'GUARDIAN_RELINKED_AFTER_REVIEW'), 1,
  'B24: RELINK is audited');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
  WHERE g.profile_id = '00000000-0000-0000-0000-000000000040' AND sg.student_id = '11111111-1111-1111-1111-111111110001'), 0,
  'B24: the previous login no longer reaches the child');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT count(*) FROM public.guardian_link_reviews$sql$, '42501',
  'B24: anon cannot read reviews');
RESET ROLE;
ROLLBACK;

-- ---------- B24: refund request idempotency ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status,
    initiated_by, allocation_id, requires_deposit_clearance, client_request_id)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '11111111-1111-1111-1111-11111111af01','', 1000, 'Overcharged for mess', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000020', NULL, false, '5f0b2a4e-0000-4000-8000-00000000b241')
$sql$), 1, 'B24: first refund request with a key is accepted');
SELECT pg_temp.assert_hint($sql$
  INSERT INTO public.refunds (tenant_id, property_id, student_id, payment_id, refund_number, amount_paise, reason, mode, status,
    initiated_by, allocation_id, requires_deposit_clearance, client_request_id)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110001',
          '11111111-1111-1111-1111-11111111af01','', 1000, 'Overcharged for mess', 'ORIGINAL_METHOD', 'PENDING_APPROVAL',
          '00000000-0000-0000-0000-000000000020', NULL, false, '5f0b2a4e-0000-4000-8000-00000000b241')
$sql$, 'REFUND_IDEMPOTENT_REPLAY', 'B24: a retried refund request is reported as a replay, not a second refund');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.refunds WHERE client_request_id = '5f0b2a4e-0000-4000-8000-00000000b241'), 1,
  'B24: exactly one refund for the key');
ROLLBACK;

-- ---------- B24: PAYMENT_RECEIVED recipients (relationship-gated) ----------
-- (invoice_id NULL keeps fn_recompute_invoice out of the fixture; the trigger does not need an invoice.)
BEGIN;
UPDATE public.guardians SET portal_access_enabled = true
 WHERE id IN ('11111111-1111-1111-1111-11111111d001','11111111-1111-1111-1111-11111111d002');
UPDATE public.student_guardians SET portal_access_enabled = true, can_view_finance = true
 WHERE guardian_id = '11111111-1111-1111-1111-11111111d001';
INSERT INTO public.payments (id, tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise, status, paid_at)
VALUES ('11111111-1111-1111-1111-1111111b2401','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001',NULL,'','CASH', 100, 'CAPTURED', now());
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'PAYMENT_RECEIVED'
  AND payload->>'payment_id' = '11111111-1111-1111-1111-1111111b2401'
  AND ((recipient_user_id = '00000000-0000-0000-0000-000000000020' AND payload->>'audience' = 'STUDENT')
    OR (recipient_user_id = '00000000-0000-0000-0000-000000000040' AND payload->>'audience' = 'PARENT'))), 2,
  'B24: student + linked guardian with finance access told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'PAYMENT_RECEIVED'
  AND payload->>'payment_id' = '11111111-1111-1111-1111-1111111b2401'
  AND recipient_user_id NOT IN ('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000040')), 0,
  'B24: no other parent, staff member or tenant told');
-- Account-level portal access off -> the guardian is no longer told.
UPDATE public.guardians SET portal_access_enabled = false WHERE id = '11111111-1111-1111-1111-11111111d001';
INSERT INTO public.payments (id, tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise, status, paid_at)
VALUES ('11111111-1111-1111-1111-1111111b2402','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001',NULL,'','CASH', 100, 'CAPTURED', now());
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'PAYMENT_RECEIVED'
  AND payload->>'payment_id' = '11111111-1111-1111-1111-1111111b2402'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000040'), 0, 'B24: account-level portal off -> parent not told');
-- Unlinked -> not told either.
UPDATE public.guardians SET portal_access_enabled = true WHERE id = '11111111-1111-1111-1111-11111111d001';
UPDATE public.student_guardians SET unlinked_at = now() WHERE guardian_id = '11111111-1111-1111-1111-11111111d001';
INSERT INTO public.payments (id, tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise, status, paid_at)
VALUES ('11111111-1111-1111-1111-1111111b2403','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001',NULL,'','CASH', 100, 'CAPTURED', now());
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'PAYMENT_RECEIVED'
  AND payload->>'payment_id' = '11111111-1111-1111-1111-1111111b2403'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000040'), 0, 'B24: unlinked guardian not told');
ROLLBACK;

-- ---------- B24: complaint status audit + revoked recipients ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- assigned A1 block-A warden
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  UPDATE public.complaints SET status = 'RESOLVED', resolution_summary = 'Fixed the tap', resolved_by = '00000000-0000-0000-0000-000000000011'
   WHERE id = '11111111-1111-1111-1111-11111111ca02'
$sql$), 1, 'B24: warden resolves an assigned complaint (direct RLS update)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'COMPLAINT_STATUS_CHANGED'
  AND entity_id = '11111111-1111-1111-1111-11111111ca02' AND actor_user_id = '00000000-0000-0000-0000-000000000011'
  AND before_data->>'status' = 'IN_PROGRESS' AND after_data->>'status' = 'RESOLVED'), 1,
  'B24: the warden''s status change is audited with the actor');
-- A revoked admin (is_active kept true on purpose: revoked_at alone must be enough) is not told.
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000014' AND role = 'HOSTEL_ADMIN';
INSERT INTO public.complaints (tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description, status)
SELECT '11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
       '11111111-1111-1111-1111-111111110001', c.id, 'C-B24-0001', 'B24 complaint', 'desc', 'OPEN'
  FROM public.complaint_categories c WHERE c.property_id = '11111111-1111-1111-1111-11111111a001' ORDER BY c.display_order LIMIT 1;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'COMPLAINT_CREATED'
  AND payload->>'complaint_number' = 'C-B24-0001' AND recipient_user_id = '00000000-0000-0000-0000-000000000014'), 0,
  'B24: a revoked admin is not told about a new complaint');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'COMPLAINT_CREATED'
  AND payload->>'complaint_number' = 'C-B24-0001' AND recipient_user_id = '00000000-0000-0000-0000-000000000010'), 1,
  'B24: the active admin is told');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'B24'), 1,
  'B24: capability key is published');
ROLLBACK;

-- =============================================================================
-- SECTION — S3 / B25: accountant student access
-- (20261208092200_accountant_student_finance_directory.sql)
-- accountant_A (..013) is tenant-wide in the seed; live accountants are property-scoped, so most
-- blocks pin the assignment to property A1 (..a001). Student 01 = A1, Student 09 = A2,
-- Student B01 = tenant B. Guardian d001 = Student 01's.
-- =============================================================================

-- ---------- finance-only accountant: no base-table rows, finance identity via RPC ----------
BEGIN;
UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001'
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students), 0,
  'B25: finance-only accountant reads no students rows (no tenant-wide read any more)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE id = '11111111-1111-1111-1111-111111110001' AND phone IS NOT NULL), 0,
  'B25: finance-only accountant cannot read student PII (phone) via the base table');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians), 0,
  'B25: finance-only accountant reads no guardians');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians), 0,
  'B25: finance-only accountant reads no student_guardians links');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['11111111-1111-1111-1111-111111110001']::uuid[]) l WHERE l.full_name = 'Student 01'), 1,
  'B25: own-property label (name) through fn_student_finance_labels');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['11111111-1111-1111-1111-111111110009']::uuid[])), 0,
  'B25: wrong property (A2) student is not labelled');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['22222222-2222-2222-2222-222222220001']::uuid[])), 0,
  'B25: cross-tenant student is not labelled');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.fn_student_finance_directory(
  '11111111-1111-1111-1111-11111111a001')), 1, 'B25: own-property finance directory');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_student_finance_directory('11111111-1111-1111-1111-11111111a002')$sql$,
  '42501', 'B25: wrong-property finance directory denied');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_student_finance_directory('22222222-2222-2222-2222-22222222a001')$sql$,
  '42501', 'B25: cross-tenant finance directory denied');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_student_finance_counts('11111111-1111-1111-1111-11111111a002')$sql$,
  '42501', 'B25: wrong-property counts denied');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_directory(
  '11111111-1111-1111-1111-11111111a001', '+911000000020')), 0,
  'B25: directory search never matches a phone number');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_student_finance_access('00000000-0000-0000-0000-000000000010','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001')$sql$,
  '42501', 'B25: the internal access helper is not callable by clients');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM regexp_matches(
  pg_get_function_result('public.fn_student_finance_labels(uuid[])'::regprocedure),
  '\m(phone|email|date_of_birth|gender|photo_path|metadata|academic_institute)\M', 'g')), 0,
  'B25: the finance label shape carries no PII column');
SELECT pg_temp.assert_eq((SELECT count(*) FROM regexp_matches(
  pg_get_function_result('public.fn_student_finance_directory(uuid, text, text, text, integer, integer)'::regprocedure),
  '\m(phone|email|date_of_birth|gender|photo_path|metadata|academic_institute)\M', 'g')), 0,
  'B25: the finance directory shape carries no PII column');
ROLLBACK;

-- ---------- consumers that used to read students through RLS keep working ----------
BEGIN;
UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001'
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_aging_invoices('11111111-1111-1111-1111-11111111a001', 100, 0)
  WHERE student_name IS NULL), 0, 'B25: aging rows keep the student name for a finance-only accountant');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_add_student_charge('11111111-1111-1111-1111-111111110001', 1000, current_date + 7, 'B25 charge');
  PERFORM pg_temp.assert_eq(((r->>'student_id') = '11111111-1111-1111-1111-111111110001')::int, 1,
    'B25: finance-only accountant can still add a charge for an own-property student');
END $$;
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110009', 1000, current_date + 7, 'x')$sql$,
  'P0002', 'B25: charge for a wrong-property student -> Student not found');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_add_student_charge('22222222-2222-2222-2222-222222220001', 1000, current_date + 7, 'x')$sql$,
  'P0002', 'B25: charge for a cross-tenant student -> Student not found');
ROLLBACK;

-- ---------- revoked / suspended accountant ----------
BEGIN;
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['11111111-1111-1111-1111-111111110001']::uuid[])), 0, 'B25: revoked accountant gets no labels');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_student_finance_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  '42501', 'B25: revoked accountant directory denied');
ROLLBACK;

-- ---------- every other role unchanged ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students), 15, 'B25: admin still reads tenant students');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.guardians), 3, 'B25: admin still reads tenant guardians');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians), 3, 'B25: admin still reads links');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.fn_student_finance_directory('11111111-1111-1111-1111-11111111a002')), 1,
  'B25: admin can use the finance directory on any tenant property');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- WARDEN A1 block A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students WHERE property_id = '11111111-1111-1111-1111-11111111a001'), 1,
  'B25: warden still reads property students');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.guardians), 1, 'B25: warden still reads guardians');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians), 1, 'B25: warden still reads links');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- parent_01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE profile_id = '00000000-0000-0000-0000-000000000040'), 1,
  'B25: parent still reads own guardian row');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians WHERE guardian_id = '11111111-1111-1111-1111-11111111d001'), 1,
  'B25: parent still reads own link');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_student_finance_directory('11111111-1111-1111-1111-11111111a001')$sql$,
  '42501', 'B25: parent cannot use the finance directory');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id = '11111111-1111-1111-1111-111111110001'), 1,
  'B25: student still reads own row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['11111111-1111-1111-1111-111111110002']::uuid[])), 0, 'B25: student gets no finance labels of others');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_student_finance_labels(
  ARRAY['11111111-1111-1111-1111-111111110001']::uuid[])), 0, 'B25: other-tenant admin gets no labels');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_throws($sql$SELECT * FROM public.fn_student_finance_labels(ARRAY['11111111-1111-1111-1111-111111110001']::uuid[])$sql$,
  'B25: anon cannot call fn_student_finance_labels');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'B25'), 1,
  'B25: capability key is published');
ROLLBACK;

-- =============================================================================
-- SECTION — Collab review fixes (2026-12-08)
--   20261208092000 (B23): suspended wardens skipped; opt-in reported only for reachable admins; an escalation
--                         with nobody to tell is retried later.
--   20261208092100 (B24): guardian link reviews property-scoped; a DISMISS stands; refund outcome audience.
--   20261208092200 (B25): student_guardians tenant-wide read = HOSTEL_ADMIN / WARDEN (unrevoked) only.
--   20261208092300:       guardians.profile_id moves only by a reviewed RELINK or an audited UNLINK.
-- Privileged fixture writes run as pg_temp.assume_service() (no auth.uid(): the JWT claims of the last
-- assumed user stay set after RESET ROLE, and the guardian guard reads auth.uid()).
-- =============================================================================

-- ---------- D-TAKEOVER: no direct guardian re-link from a user session ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- warden A1 block A
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = '00000000-0000-0000-0000-000000000011',
  portal_access_enabled = true WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: a warden cannot move a parent login with a direct write');
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = NULL
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: a warden cannot unlink a parent login');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin A
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = '00000000-0000-0000-0000-000000000041'
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: an admin cannot move a parent login with a direct write');
SELECT set_config('hostylia.guardian_relink_review', gen_random_uuid()::text, true);
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = '00000000-0000-0000-0000-000000000041'
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: a forged relink flag without a matching OPEN review is refused');
SELECT set_config('hostylia.guardian_relink_review', '', true);
SELECT pg_temp.assert_hint($sql$INSERT INTO public.guardians (tenant_id, full_name, phone, profile_id)
  VALUES ('11111111-1111-1111-1111-111111111111', 'Collab Parent', '+919800000301', '00000000-0000-0000-0000-000000000010')$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: staff cannot create a guardian row that already carries a login');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b22'); -- HOSTEL_ADMIN of A2 only (child 01 is at A1)
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = NULL
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: an admin of another property cannot unlink this parent');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- parent_01 (owns d001)
SELECT pg_temp.assert_hint($sql$UPDATE public.guardians SET profile_id = NULL
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$,
  'GUARDIAN_RELINK_REVIEW_REQUIRED', 'Collab: a parent cannot move their own login');
-- Admin A answers for d001 (child at A1): UNLINK is allowed and audited.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.guardians SET profile_id = NULL
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$), 1, 'Collab: the answering admin unlinks the parent login');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians
  WHERE id = '11111111-1111-1111-1111-11111111d001' AND profile_id IS NULL), 1, 'Collab: the login is unlinked');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'GUARDIAN_LOGIN_UNLINKED'
  AND entity_id = '11111111-1111-1111-1111-11111111d001' AND actor_user_id = '00000000-0000-0000-0000-000000000010'
  AND before_data->>'profile_id' = '00000000-0000-0000-0000-000000000040'), 1, 'Collab: the unlink is audited');
-- The verified-phone link (no end user) still fills an empty login.
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.guardians SET profile_id = '00000000-0000-0000-0000-000000000040'
  WHERE id = '11111111-1111-1111-1111-11111111d001' AND profile_id IS NULL$sql$), 1,
  'Collab: the service role (verified-phone link) can still link an empty login');
RESET ROLE;
ROLLBACK;

-- ---------- D-TAKEOVER: review scope by property; a DISMISS stands; owner change re-opens ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume_service();
UPDATE public.guardians SET phone = '+919876500777' WHERE id = '11111111-1111-1111-1111-11111111d001';
RESET ROLE;
INSERT INTO auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'collab.claimant@hostylia.test', '919876500777', now(), '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'collab.owner2@hostylia.test', NULL, NULL, '{}');
SELECT pg_temp.assume_service();
SELECT public.fn_post_login_link('00000000-0000-0000-0000-0000000000c1');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GUARDIAN_LINK_REVIEW'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000b22'), 0, 'Collab: the A2-only admin is not told');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b22');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews), 0,
  'Collab: an admin of another property reads no review (no claimant phone)');
RESET ROLE;
DO $$
DECLARE v_review uuid; r jsonb; v_alerts bigint;
BEGIN
  SELECT id INTO v_review FROM public.guardian_link_reviews WHERE claimant_user_id = '00000000-0000-0000-0000-0000000000c1';
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000b22');
  PERFORM pg_temp.assert_hint(format($f$SELECT public.fn_resolve_guardian_link_review(%L, 'RELINK', 'looks fine')$f$, v_review),
    'REVIEW_FORBIDDEN', 'Collab: an admin of another property cannot resolve');
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000010');
  PERFORM public.fn_resolve_guardian_link_review(v_review, 'DISMISS', 'Not the parent, checked by phone');
  PERFORM set_config('role', 'none', true);  -- back to the session user
  SELECT count(*) INTO v_alerts FROM public.notifications WHERE event_type = 'GUARDIAN_LINK_REVIEW';
  -- The claimant opens the app again: the DISMISS stands.
  PERFORM pg_temp.assume_service();
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000000c1');
  PERFORM pg_temp.assert_eq((r->>'guardian_reviews_opened')::bigint, 0, 'Collab: a dismissed claimant opens no new review');
  PERFORM pg_temp.assert_eq((r->>'guardian_review_pending')::boolean::int, 0, 'Collab: nothing pending after a DISMISS');
  PERFORM set_config('role', 'none', true);  -- back to the session user
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.guardian_link_reviews
    WHERE guardian_id = '11111111-1111-1111-1111-11111111d001' AND status = 'OPEN'), 0, 'Collab: no OPEN review after a DISMISS');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GUARDIAN_LINK_REVIEW'), v_alerts,
    'Collab: admins are not alerted again');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'GUARDIAN_LINK_CONFLICT'
    AND entity_id = '11111111-1111-1111-1111-11111111d001'), 1, 'Collab: no second conflict audit');
  PERFORM pg_temp.assert_eq((SELECT attempts FROM public.guardian_link_reviews WHERE id = v_review), 2,
    'Collab: the dismissed review counts the attempt');
  -- The record changes owner: the old decision no longer applies, a new review opens.
  PERFORM pg_temp.assume_service();
  UPDATE public.guardians SET profile_id = NULL WHERE id = '11111111-1111-1111-1111-11111111d001';
  UPDATE public.guardians SET profile_id = '00000000-0000-0000-0000-0000000000c2' WHERE id = '11111111-1111-1111-1111-11111111d001';
  r := public.fn_post_login_link('00000000-0000-0000-0000-0000000000c1');
  PERFORM pg_temp.assert_eq((r->>'guardian_reviews_opened')::bigint, 1, 'Collab: a new owner re-opens the review');
  PERFORM set_config('role', 'none', true);  -- back to the session user
END $$;
-- RELINK through the RPC still works under the new guard.
DO $$
DECLARE v_review uuid;
BEGIN
  SELECT id INTO v_review FROM public.guardian_link_reviews
   WHERE claimant_user_id = '00000000-0000-0000-0000-0000000000c1' AND status = 'OPEN';
  PERFORM pg_temp.assume('00000000-0000-0000-0000-000000000010');
  PERFORM public.fn_resolve_guardian_link_review(v_review, 'RELINK', 'Parent changed number, confirmed in person');
  PERFORM set_config('role', 'none', true);  -- back to the session user
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d001'
    AND profile_id = '00000000-0000-0000-0000-0000000000c1'), 1, 'Collab: RELINK through the RPC still moves the login');
  PERFORM pg_temp.assert_eq((current_setting('hostylia.guardian_relink_review', true) = '')::int, 1,
    'Collab: the relink flag is switched off after the RPC');
END $$;
RESET ROLE;
ROLLBACK;

-- ---------- student_guardians: tenant-wide read only for unrevoked admins / wardens ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians
  WHERE student_id = '11111111-1111-1111-1111-111111110001'), 1, 'Collab: a student reads their own guardian links');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians
  WHERE student_id <> '11111111-1111-1111-1111-111111110001'), 0, 'Collab: a student reads no other family''s links');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- parent_01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians
  WHERE guardian_id <> '11111111-1111-1111-1111-11111111d001'), 0,
  'Collab: a parent reads only their own links');
RESET ROLE;
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians), 0, 'Collab: a revoked warden reads no links');
RESET ROLE;
ROLLBACK;

-- ---------- B23: suspended staff ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
UPDATE public.profiles SET status = 'SUSPENDED' WHERE id = '00000000-0000-0000-0000-000000000011';
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111c0301', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '0', interval '2 hours', interval '5 hours');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111c0301',
  '00000000-0000-0000-0000-000000000011'), 0, 'Collab: a suspended warden is not told about a request');
SELECT pg_temp.assert_eq(pg_temp.b23_count('GATE_PASS_REQUESTED', '11111111-1111-1111-1111-1111111c0301',
  '00000000-0000-0000-0000-000000000b11'), 1, 'Collab: an active warden of the property still is');
INSERT INTO public.gate_events (id, tenant_id, property_id, block_id, student_id, direction, is_late, recorded_by, idempotency_key)
VALUES ('11111111-1111-1111-1111-1111111c03e1','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001','IN', true,
        '00000000-0000-0000-0000-000000000b11','rls-collab-late-1');
SELECT pg_temp.assert_eq(pg_temp.b23_count('LATE_ENTRY', '11111111-1111-1111-1111-1111111c03e1',
  '00000000-0000-0000-0000-000000000011'), 0, 'Collab: a suspended warden is not told about a late return');
-- A suspended admin with a stored opt-in: reported as not able to opt in, flags reported off.
INSERT INTO public.notification_preferences (tenant_id, user_id, gate_pass_requests_all, late_returns_all)
VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000014', true, true);
UPDATE public.profiles SET status = 'SUSPENDED' WHERE id = '00000000-0000-0000-0000-000000000014';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000014');
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT public.fn_get_notification_preferences(
  '11111111-1111-1111-1111-111111111111') AS r) x
  WHERE r->>'can_opt_in_gate_alerts' = 'false' AND r->>'gate_pass_requests_all' = 'false'
    AND r->>'late_returns_all' = 'false'), 1, 'Collab: a suspended admin''s opt-ins are reported off (matches delivery)');
RESET ROLE;
ROLLBACK;

-- ---------- B23: an escalation with nobody to tell is retried once an admin exists ----------
BEGIN;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'HOSTEL_ADMIN';
SELECT pg_temp.b23_pass('11111111-1111-1111-1111-1111111c0311', '11111111-1111-1111-1111-11111111a001',
  '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001', interval '31 minutes', interval '2 hours', interval '5 hours');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.fn_scan_gate_pass_escalations();
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.gate_pass_escalations
    WHERE gate_pass_id = '11111111-1111-1111-1111-1111111c0311'), 0, 'Collab: no admin -> no ledger row (not lost)');
  UPDATE public.role_assignments SET is_active = true, revoked_at = NULL
   WHERE user_id = '00000000-0000-0000-0000-000000000010' AND role = 'HOSTEL_ADMIN';
  r := public.fn_scan_gate_pass_escalations();
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'GATE_PASS_ESCALATED'
    AND payload->>'gate_pass_id' = '11111111-1111-1111-1111-1111111c0311'
    AND recipient_user_id = '00000000-0000-0000-0000-000000000010'), 1,
    'Collab: the reinstated admin gets the escalation on the next run');
  PERFORM pg_temp.assert_eq((SELECT recipient_count FROM public.gate_pass_escalations
    WHERE gate_pass_id = '11111111-1111-1111-1111-1111111c0311'), 1, 'Collab: the ledger records the recipient');
END $$;
ROLLBACK;

-- ---------- B24: refund outcome rows carry the staff initiator's portal ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin approves accountant ..013's refund cf01
SELECT public.fn_approve_refund('11111111-1111-1111-1111-11111111cf01', 'APPROVED', 'Second-signer approval');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE event_type = 'REFUND_APPROVED'
  AND recipient_user_id = '00000000-0000-0000-0000-000000000013' AND payload->>'audience' = 'ACCOUNTANT'
  AND payload->>'refund_id' = '11111111-1111-1111-1111-11111111cf01'), 1,
  'Collab: an accountant initiator''s REFUND_APPROVED row has audience ACCOUNTANT');
ROLLBACK;

-- =============================================================================
-- SECTION — Phase 7 QA fixes (2026-12-08)
--   BWR-2: 20261208092500_revoke_check_rate_limit_from_clients.sql (check_rate_limit service_role only)
--   SEC-1: 20261208092400_confirm_admission_verified_match.sql (fn_match_verified_account)
-- =============================================================================

-- ---------- BWR-2: clients cannot touch rate-limit buckets ----------
BEGIN;
SELECT pg_temp.assert_eq((has_function_privilege('anon', 'public.check_rate_limit(text,integer,integer)', 'EXECUTE'))::int, 0,
  'BWR-2: anon has no EXECUTE on check_rate_limit');
SELECT pg_temp.assert_eq((has_function_privilege('authenticated', 'public.check_rate_limit(text,integer,integer)', 'EXECUTE'))::int, 0,
  'BWR-2: authenticated has no EXECUTE on check_rate_limit');
SELECT pg_temp.assert_eq((has_function_privilege('service_role', 'public.check_rate_limit(text,integer,integer)', 'EXECUTE'))::int, 1,
  'BWR-2: service_role keeps EXECUTE on check_rate_limit');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.check_rate_limit('otp-hook:9876500911', 1, 600)$sql$,
  '42501', 'BWR-2: anon cannot pre-fill another phone''s otp-hook bucket');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.check_rate_limit('otp:+919876500911', 1, 600)$sql$,
  '42501', 'BWR-2: a signed-in user cannot pre-fill another phone''s otp bucket');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.rate_limits
  WHERE bucket_key IN ('otp-hook:9876500911', 'otp:+919876500911')), 0, 'BWR-2: no bucket row was written by a client');
ROLLBACK;

-- ---------- SEC-1: confirm_admission matches only Auth-verified identifiers ----------
-- Student contact on file: sec1.student@hostylia.test / +91 98765 00911.
--   ..0e1 squatter: own verified email, then self-sets the student's email AND phone on public.profiles;
--   ..0e2 the student's email in auth.users, not yet confirmed (then confirmed);
--   ..0e3 a different login holding the student's phone, verified (makes the match ambiguous).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.fn_match_verified_account('sec1.student@hostylia.test', '+919876500911')$sql$,
  '42501', 'SEC-1: authenticated cannot call fn_match_verified_account (service_role only)');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.fn_match_verified_account('sec1.student@hostylia.test', '+919876500911')$sql$,
  '42501', 'SEC-1: anon cannot call fn_match_verified_account');
RESET ROLE;
INSERT INTO auth.users (id, email, email_confirmed_at, phone, phone_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'sec1.squatter@hostylia.test', now(), NULL, NULL, '{}');
-- What the squatter can do from their own session (phase1_profiles_self_all): no verification involved.
SELECT pg_temp.assume('00000000-0000-0000-0000-0000000000e1');
UPDATE public.profiles SET email = 'sec1.student@hostylia.test', phone = '9876500911'
 WHERE id = '00000000-0000-0000-0000-0000000000e1';
RESET ROLE;
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('sec1.student@hostylia.test', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'none')::int, 1,
    'SEC-1: a profile with a self-set (unverified) email + phone is NOT matched');
  PERFORM set_config('role', 'none', true);  -- back to the session user

  INSERT INTO auth.users (id, email, email_confirmed_at, phone, phone_confirmed_at, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000000e2', 'sec1.student@hostylia.test', NULL, NULL, NULL, '{}');
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('sec1.student@hostylia.test', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'none')::int, 1, 'SEC-1: an unconfirmed auth email is NOT matched');
  PERFORM set_config('role', 'none', true);

  UPDATE auth.users SET email_confirmed_at = now() WHERE id = '00000000-0000-0000-0000-0000000000e2';
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('  SEC1.Student@hostylia.test ', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'ok' AND r->>'profile_id' = '00000000-0000-0000-0000-0000000000e2')::int, 1,
    'SEC-1: the confirmed auth email matches (case/space-insensitive), never the squatter');
  PERFORM set_config('role', 'none', true);

  -- The squatter's self-set phone must go before another profile can hold the number (profile phone guard).
  UPDATE public.profiles SET phone = NULL WHERE id = '00000000-0000-0000-0000-0000000000e1';
  INSERT INTO auth.users (id, email, email_confirmed_at, phone, phone_confirmed_at, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-0000000000e3', NULL, NULL, '919876500911', NULL, '{}');
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('sec1.student@hostylia.test', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'ok' AND r->>'profile_id' = '00000000-0000-0000-0000-0000000000e2')::int, 1,
    'SEC-1: an unconfirmed auth phone does not count');
  PERFORM set_config('role', 'none', true);

  UPDATE auth.users SET phone_confirmed_at = now() WHERE id = '00000000-0000-0000-0000-0000000000e3';
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('sec1.student@hostylia.test', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'ambiguous' AND (r->>'count')::int = 2)::int, 1,
    'SEC-1: two verified logins (email one, phone another) -> ambiguous, nothing picked');
  r := public.fn_match_verified_account(NULL, '09876500911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'ok' AND r->>'profile_id' = '00000000-0000-0000-0000-0000000000e3')::int, 1,
    'SEC-1: the verified phone matches in any stored format');
  r := public.fn_match_verified_account(NULL, '500911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'none')::int, 1, 'SEC-1: a partial number matches nobody');
  PERFORM set_config('role', 'none', true);

  UPDATE auth.users SET banned_until = now() + interval '1 day' WHERE id = '00000000-0000-0000-0000-0000000000e2';
  UPDATE auth.users SET deleted_at = now() WHERE id = '00000000-0000-0000-0000-0000000000e3';
  PERFORM pg_temp.assume_service();
  r := public.fn_match_verified_account('sec1.student@hostylia.test', '+91 98765 00911');
  PERFORM pg_temp.assert_eq((r->>'status' = 'none')::int, 1, 'SEC-1: banned and deleted logins are never matched');
  PERFORM set_config('role', 'none', true);
END $$;
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — Phase 7 QA follow-ups (2026-12-08)
--   20261208092600 (BWR-1): revoked_at set => is_active forced false (trigger + backfill).
--   20261208092600 (BWR-5): wardens read / write guardians and guardian links of their own properties
--                           only; fn_staff_upsert_guardian keeps tenant-wide phone de-duplication.
--   20261208090200 (BWR-4): notice helpers read auth.uid() themselves (no user-id oracle); notices stay
--                           tenant-wide for staff (D9) and never cross tenants.
--   20261208090800 (BWR-3): complaint-media creator delete, at the storage level, outside its window.
-- Guardian ..d0b5 = linked to Student 09 (property A2); ..d0b6 = no link yet.
-- =============================================================================

-- ---------- BWR-1: a revoked role is inactive, whatever wrote it ----------
BEGIN;
UPDATE public.role_assignments SET revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN' AND is_active), 0,
  'BWR-1: setting revoked_at alone leaves the assignment inactive');
INSERT INTO public.role_assignments (tenant_id, user_id, role, is_active, revoked_at)
VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000021','ACCOUNTANT', true, now());
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id = '00000000-0000-0000-0000-000000000021' AND role = 'ACCOUNTANT' AND is_active), 0,
  'BWR-1: a row inserted revoked-but-active is stored inactive');
SELECT pg_temp.assert_eq(public.has_tenant_role('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111', 'WARDEN')::int, 0,
  'BWR-1: legacy is_active-only helpers (has_tenant_role) see the revocation');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians), 0, 'BWR-1: a revoked warden reads no guardians');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians), 0, 'BWR-1: a revoked warden reads no guardian links');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students), 0, 'BWR-1: a revoked warden reads no students');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.guardians SET occupation = 'x'
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$), 0, 'BWR-1: a revoked warden updates no guardian');
RESET ROLE;
UPDATE public.role_assignments SET revoked_at = NULL, is_active = true
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assert_eq(public.has_tenant_role('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111', 'WARDEN')::int, 1,
  'BWR-1: reinstating (revoked_at cleared) works as before');
ROLLBACK;

-- ---------- BWR-5: warden guardian scope ----------
BEGIN;
INSERT INTO public.guardians (id, tenant_id, full_name, phone) VALUES
  ('11111111-1111-1111-1111-11111111d0b5','11111111-1111-1111-1111-111111111111','BWR5 Guardian A2','+919876500095'),
  ('11111111-1111-1111-1111-11111111d0b6','11111111-1111-1111-1111-111111111111','BWR5 Unlinked','+919876500096');
INSERT INTO public.student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110009',
        '11111111-1111-1111-1111-11111111d0b5','MOTHER', true);

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- WARDEN A1 block A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d001'), 1,
  'BWR-5: warden reads the guardian of a student in their property');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.student_guardians
  WHERE student_id = '11111111-1111-1111-1111-111111110001'), 1, 'BWR-5: ... and that student''s link');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'), 0,
  'BWR-5: wrong property - warden cannot read a guardian of an A2 student');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians
  WHERE student_id = '11111111-1111-1111-1111-111111110009'), 0, 'BWR-5: wrong property - no A2 link rows');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE tenant_id = '22222222-2222-2222-2222-222222222222'), 0,
  'BWR-5: cross-tenant guardians stay hidden');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b6'), 1,
  'BWR-5: a guardian with no link yet is visible (create-then-link flow)');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.guardians SET occupation = 'x'
  WHERE id = '11111111-1111-1111-1111-11111111d0b5'$sql$), 0, 'BWR-5: wrong property - warden updates nothing');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.guardians SET occupation = 'Engineer'
  WHERE id = '11111111-1111-1111-1111-11111111d001'$sql$), 1, 'BWR-5: own property - warden updates the guardian');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO public.student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110009','11111111-1111-1111-1111-11111111d0b6','FATHER', false)$sql$,
  '42501', 'BWR-5: wrong property - warden cannot link a guardian to an A2 student');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO public.student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-11111111d0b6','FATHER', false)$sql$),
  1, 'BWR-5: own property - warden links a guardian');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM public.student_guardians
  WHERE student_id = '11111111-1111-1111-1111-111111110009'$sql$), 0, 'BWR-5: wrong property - warden deletes no link');

-- Blocks: students RLS is property-level, so the block-B warden sees the same students and guardians.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- WARDEN A1 block B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id = '11111111-1111-1111-1111-111111110001'), 1,
  'BWR-5: block-B warden reads Student 01 (property-level students RLS)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d001'), 1,
  'BWR-5: ... and exactly the same guardian access (never wider or narrower than students)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'), 0,
  'BWR-5: block-B warden: wrong-property guardian hidden');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'), 1,
  'BWR-5: hostel admin stays tenant-wide');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'), 0,
  'BWR-5: another tenant''s admin cannot read it');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- parent_01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'), 0,
  'BWR-5: a parent cannot read another family''s guardian');
RESET ROLE;

-- students_view switched off on the warden's assignment: no students, so no guardians either.
UPDATE public.role_assignments SET permissions = '{"students_view": false}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d001'), 0,
  'BWR-5: a warden without students_view reads no linked guardian');
RESET ROLE;
ROLLBACK;

-- ---------- BWR-5: fn_staff_upsert_guardian ----------
BEGIN;
INSERT INTO public.guardians (id, tenant_id, full_name, phone) VALUES
  ('11111111-1111-1111-1111-11111111d0b5','11111111-1111-1111-1111-111111111111','BWR5 Guardian A2','+919876500095');
INSERT INTO public.student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-111111110009',
        '11111111-1111-1111-1111-11111111d0b5','MOTHER', true);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- WARDEN A1
SELECT pg_temp.assert_eq((public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001',
  'Sibling Mother', '+919876500095', 'bwr5@hostylia.test') = '11111111-1111-1111-1111-11111111d0b5')::int, 1,
  'BWR-5: same phone re-uses the tenant''s guardian at another property (returns the id only)');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110009',
  'X', '+919876500097', NULL)$sql$, '42501', 'BWR-5: upsert for a wrong-property student is denied');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('22222222-2222-2222-2222-222222220001',
  'X', '+919876500097', NULL)$sql$, '42501', 'BWR-5: upsert for a cross-tenant student is denied');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001',
  '  ', '+919876500097', NULL)$sql$, '22023', 'BWR-5: a blank name is rejected');
DO $$
DECLARE v uuid;
BEGIN
  v := public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001', 'New Guardian', '+919876500098', NULL);
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = v), 1,
    'BWR-5: a new phone creates a guardian the warden can see until it is linked');
END $$;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- ACCOUNTANT A
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001',
  'X', '+919876500097', NULL)$sql$, '42501', 'BWR-5: an accountant cannot upsert guardians');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001',
  'X', '+919876500097', NULL)$sql$, '42501', 'BWR-5: a student cannot upsert their own guardian');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_staff_upsert_guardian('11111111-1111-1111-1111-111111110001',
  'X', '+919876500097', NULL)$sql$, '42501', 'BWR-5: anon cannot call fn_staff_upsert_guardian');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d0b5'
  AND full_name = 'BWR5 Guardian A2' AND email = 'bwr5@hostylia.test'), 1,
  'BWR-5: the shared guardian keeps its name; only the missing email was filled in');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE phone = '+919876500095'), 1,
  'BWR-5: no duplicate guardian was created');
ROLLBACK;

-- ---------- BWR-4: notice helpers are caller-only; staff notices tenant-wide (D9), never cross-tenant ----------
BEGIN;
SELECT pg_temp.assert_eq((to_regprocedure('public.fn_is_tenant_staff(uuid, uuid)') IS NULL)::int, 1,
  'BWR-4: no fn_is_tenant_staff(user_id, tenant_id) oracle exists');
SELECT pg_temp.assert_eq((to_regprocedure('public.fn_student_can_read_notice(uuid, uuid, uuid, uuid, text)') IS NULL)::int, 1,
  'BWR-4: no fn_student_can_read_notice(user_id, ...) oracle exists');
INSERT INTO public.notices (id, tenant_id, property_id, title, body, status, audience_type, published_at) VALUES
  ('11111111-1111-1111-1111-1111111bf401','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',
   'A2 roster','Night duty','PUBLISHED','WARDENS', now()),
  ('11111111-1111-1111-1111-1111111bf402','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',
   'A2 all','Water cut','PUBLISHED','ALL', now());
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student_01 (A1)
SELECT pg_temp.assert_eq(public.fn_is_tenant_staff('11111111-1111-1111-1111-111111111111')::int, 0,
  'BWR-4: fn_is_tenant_staff answers for the caller only (a student is not staff)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN
  ('11111111-1111-1111-1111-1111111bf401','11111111-1111-1111-1111-1111111bf402')), 0,
  'BWR-4: an A1 student reads neither A2 notice (wrong property / wrong audience)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000028'); -- student_09 (A2)
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id = '11111111-1111-1111-1111-1111111bf402'), 1,
  'BWR-4: an A2 student reads the A2 ALL notice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id = '11111111-1111-1111-1111-1111111bf401'), 0,
  'BWR-4: ... but not the WARDENS notice');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- WARDEN A1
SELECT pg_temp.assert_eq(public.fn_is_tenant_staff('11111111-1111-1111-1111-111111111111')::int, 1,
  'BWR-4: fn_is_tenant_staff is true for the warden''s own tenant');
SELECT pg_temp.assert_eq(public.fn_is_tenant_staff('22222222-2222-2222-2222-222222222222')::int, 0,
  'BWR-4: ... and false for another tenant');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id = '11111111-1111-1111-1111-1111111bf401'), 1,
  'D9: an A1 warden reads a published A2 staff notice (staff notices are tenant-wide by decision)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- HOSTEL_ADMIN B
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notices WHERE id IN
  ('11111111-1111-1111-1111-1111111bf401','11111111-1111-1111-1111-1111111bf402')), 0,
  'D9: another tenant''s admin reads none of them');
RESET ROLE;
ROLLBACK;

-- ---------- BWR-3: complaint-media creator delete outside its window (storage level) ----------
BEGIN;
-- ..cbf1 Student 01, 11 minutes old;  ..cbf2 Student 01, fresh, photo registered in documents;
-- ..cbf3 raised by Parent 01, fresh.
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by, created_at)
SELECT v.id::uuid, '11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
       '11111111-1111-1111-1111-111111110001',
       (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
       v.num, 'BWR3 complaint', 'Photo upload failed', 'OPEN', now() + interval '1 day', v.by::uuid, now() - v.age::interval
  FROM (VALUES
    ('11111111-1111-1111-1111-11111111cbf1','C-BWR3-0001','00000000-0000-0000-0000-000000000020','11 minutes'),
    ('11111111-1111-1111-1111-11111111cbf2','C-BWR3-0002','00000000-0000-0000-0000-000000000020','0 minutes'),
    ('11111111-1111-1111-1111-11111111cbf3','C-BWR3-0003','00000000-0000-0000-0000-000000000040','0 minutes')
  ) AS v(id, num, by, age);
INSERT INTO public.documents (tenant_id, property_id, owner_type, owner_id, document_type, storage_bucket, storage_path,
                              original_filename, mime_type, size_bytes, status, verification_status, created_by) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','COMPLAINT','11111111-1111-1111-1111-11111111cbf2','PHOTO','complaint-media',
   '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf2/1-0-ok.jpg',
   'ok.jpg','image/jpeg',100,'AVAILABLE','NOT_REQUIRED','00000000-0000-0000-0000-000000000020');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf1/1-0-old.jpg','{}'),
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf2/1-0-ok.jpg','{}'),
  ('complaint-media','11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf3/1-0-p.jpg','{}');
SET LOCAL storage.allow_delete_query = 'true';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf1/1-0-old.jpg'
$sql$), 0, 'BWR-3: the creator cannot delete an upload once the complaint is older than 10 minutes');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf2/1-0-ok.jpg'
$sql$), 0, 'BWR-3: the creator cannot delete an upload already registered in documents');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf3/1-0-p.jpg'
$sql$), 0, 'BWR-3: the student cannot delete the upload of a complaint their parent raised');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02 (not the creator)
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf3/1-0-p.jpg'
$sql$), 0, 'BWR-3: another parent cannot delete it');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (creator)
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  DELETE FROM storage.objects WHERE bucket_id='complaint-media'
     AND name='11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cbf3/1-0-p.jpg'
$sql$), 1, 'BWR-3: the parent who raised a fresh complaint removes their own failed upload');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND name LIKE '%/11111111-1111-1111-1111-11111111cbf_/%'), 2, 'BWR-3: only the parent''s own fresh upload was removed');
ROLLBACK;

-- =============================================================================
-- Legacy role-helper oracle (20261208092700_private_role_helpers.sql)
--   * Helpers live in private; public keeps caller-only wrappers with the same names.
--   * A client asking about another user gets false / NULL; about itself, the real answer.
--   * Trusted callers (postgres, service_role, SECURITY DEFINER functions and triggers) may ask
--     about anyone, so notification fan-out keeps working.
--   * fn_complaint_resolved_by_support answers "resolved by Super Admin?" for readable complaints only.
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef AND p.proargnames[1] IN ('_user_id', 'p_user_id')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))), 0,
  'HLP: no client-callable SECURITY DEFINER helper taking a user id is left in public');
-- Later migrations add other definer functions to private (rls_my_*, staff catalog, broadcast trigger,
-- is_payment_recorder), so count only the moved helpers: a private definer with a same-name,
-- same-arguments SECURITY INVOKER wrapper in public.
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.prosecdef
    AND EXISTS (SELECT 1 FROM pg_proc w WHERE w.pronamespace = 'public'::regnamespace AND w.proname = p.proname
                  AND w.proargtypes = p.proargtypes AND NOT w.prosecdef)), 93,
  'HLP: the 92 moved helpers and can_process_refunds live in private, each behind a public invoker wrapper');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname IN ('has_tenant_role', 'is_super_admin', 'can_view_students') AND NOT p.prosecdef), 3,
  'HLP: the public names are SECURITY INVOKER wrappers');
SELECT pg_temp.assert_ge((SELECT count(*) FROM pg_policies
  WHERE qual ~ 'private\.has_tenant_role\(' OR with_check ~ 'private\.has_tenant_role\('), 1,
  'HLP: existing policies call the private implementation (no wrapper hop)');

-- Trusted: postgres may ask about anyone.
SELECT pg_temp.assert_eq(public.is_super_admin('00000000-0000-0000-0000-000000000001')::int, 1,
  'HLP: postgres asks about another user and gets the real answer');

-- Client asking about itself: unchanged.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq(public.has_tenant_role('00000000-0000-0000-0000-000000000010',
  '11111111-1111-1111-1111-111111111111', 'HOSTEL_ADMIN')::int, 1, 'HLP: an admin asking about themself still gets true');
SELECT pg_temp.assert_eq(public.is_hostel_admin('00000000-0000-0000-0000-000000000010',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::int, 1,
  'HLP: is_hostel_admin about yourself still answers');
-- Client asking about someone else: closed.
SELECT pg_temp.assert_eq(public.has_tenant_role('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111', 'WARDEN')::int, 0, 'HLP: an admin cannot ask whether another user is a warden');
SELECT pg_temp.assert_eq(public.is_super_admin('00000000-0000-0000-0000-000000000001')::int, 0,
  'HLP: a tenant admin cannot ask whether another user is a super admin');
SELECT pg_temp.assert_eq((public.get_user_role('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111') IS NULL)::int, 1, 'HLP: get_user_role about another user is NULL');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02
SELECT pg_temp.assert_eq(public.is_guardian_of_student('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111110001')::int, 0, 'HLP: a student cannot probe which parent is linked to another student');
SELECT pg_temp.assert_eq(public.can_view_students('00000000-0000-0000-0000-000000000011',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::int, 0,
  'HLP: a student cannot probe a warden''s property access');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students), 1, 'HLP: RLS through the moved helpers still works (own row)');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students), 1, 'HLP: a warden still reads students through the moved helpers');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_eq(public.is_own_student('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111110001')::int, 0, 'HLP: anon gets false from the anon-callable helpers');
RESET ROLE;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(public.is_super_admin('00000000-0000-0000-0000-000000000001')::int, 1,
  'HLP: service_role may ask about anyone');
RESET ROLE;

-- Fan-out from a SECURITY DEFINER trigger still checks other users: a warden comment notifies the student.
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by, resolved_by, resolved_at, resolution_summary)
VALUES ('11111111-1111-1111-1111-11111111cc71', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-HLP-0001', 'Helper test', 'Resolved by support', 'RESOLVED', now() + interval '1 day',
        '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000001', now(), 'Done'),
       ('11111111-1111-1111-1111-11111111cc72', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-HLP-0002', 'Helper test', 'Resolved by the warden', 'RESOLVED', now() + interval '1 day',
        '00000000-0000-0000-0000-000000000020', '00000000-0000-0000-0000-000000000011', now(), 'Done');
SELECT set_config('hlp.before', (SELECT count(*) FROM public.notifications
  WHERE recipient_user_id = '00000000-0000-0000-0000-000000000020')::text, true);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
INSERT INTO public.complaint_comments (tenant_id, property_id, complaint_id, author_user_id, body)
VALUES ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111cc71', '00000000-0000-0000-0000-000000000011', 'Checking now');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaint_comments
  WHERE complaint_id = '11111111-1111-1111-1111-11111111cc71' AND author_role::text = 'WARDEN'), 1,
  'HLP: the invoker comment trigger (author = caller) still stamps the author role');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id = '00000000-0000-0000-0000-000000000020') - current_setting('hlp.before')::bigint, 1,
  'HLP: the definer fan-out still asks about the recipient (student notified of the warden reply)');

-- "Resolved by Super Admin" label, scoped to readable complaints.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (owner)
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cc71')::int, 1,
  'HLP: the student sees that support resolved their complaint');
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cc72')::int, 0,
  'HLP: a complaint resolved by staff is not labelled support');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02: cannot read it
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cc71')::int, 0,
  'HLP: an unreadable complaint answers false (no probing via complaint ids)');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Admin B, other tenant
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cc71')::int, 0,
  'HLP: cross-tenant answers false');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cc71')$sql$,
  '42501', 'HLP: anon cannot call fn_complaint_resolved_by_support');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- Workstream A (DB security) — test blocks to append to supabase/tests/rls_tests.sql
-- (before the final "=== RLS TESTS COMPLETED ===" line). Same helpers as rls_tests.sql:
-- pg_temp.assume(uuid), assume_anon(), assume_service(), assert_eq, assert_ge, assert_throws,
-- assert_sqlstate, affected. Fixtures from supabase/seed.sql.
--
-- REQUIRED CHANGE to the existing "Legacy role-helper oracle" block in rls_tests.sql:
--   its fixtures ..cc71 / ..cc72 are inserted with status 'OPEN' and a resolved_by. Since
--   20261208092800 fn_complaint_resolved_by_support only answers for RESOLVED / CLOSED complaints with
--   resolved_at set, so the assertion 'HLP: the student sees that support resolved their complaint'
--   would fail. Change both fixture rows to: status 'RESOLVED', resolved_at now(),
--   resolution_summary 'Done' (inserted as postgres, so the resolved_by stamp keeps the value).
--   The 'HLP: the invoker comment trigger ... still stamps the author role' assertion is unchanged.
-- =============================================================================

-- =============================================================================
-- SECTION — 20261208092700 follow-ups: nested calls, PUBLIC execute, invoker trigger
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND has_function_privilege('public', p.oid, 'EXECUTE')), 0,
  'SEC-A: no function in private is executable by PUBLIC');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.prosecdef
    AND p.prosrc ~ ('\mpublic\.(' || (SELECT string_agg(q.proname, '|') FROM pg_proc q
                                       JOIN pg_namespace qn ON qn.oid = q.pronamespace
                                      WHERE qn.nspname = 'private' AND q.prosecdef) || ')\s*\(')), 0,
  'SEC-A: no moved helper calls a public wrapper (nested calls go to private.*)');
SELECT pg_temp.assert_ge((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.prosrc ~ '\mprivate\.[a-z_]+\s*\('), 1,
  'SEC-A: nested helper calls were rewritten to private.*');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc
  WHERE oid = 'public.fn_complaint_comment_set_author_role()'::regprocedure
    AND NOT prosecdef AND prosrc ~ 'private\.fn_complaint_comment_author_role\('), 1,
  'SEC-A: the invoker author-role trigger calls the private implementation');
-- The moved helpers still answer for RLS (explicit authenticated grant kept after the PUBLIC revoke).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students), 1,
  'SEC-A: a parent still reads the linked child through is_guardian_of_student (PUBLIC revoked)');
RESET ROLE;
-- The invoker trigger stamps the role from the private implementation.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A
INSERT INTO public.complaint_comments (tenant_id, property_id, complaint_id, author_user_id, body)
VALUES ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111ca02', '00000000-0000-0000-0000-000000000011', 'SEC-A comment');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaint_comments
  WHERE complaint_id = '11111111-1111-1111-1111-11111111ca02' AND body = 'SEC-A comment' AND author_role::text = 'WARDEN'), 1,
  'SEC-A: author role still stamped on a warden comment');
ROLLBACK;

-- =============================================================================
-- SECTION — swap_allocation_bed authorization (20261208092800 §1)
-- Fixture: alloc a1 = Student 01, bed e001 (Block A). Bed e007 (Block A, A-201) only has the CLOSED
-- allocation c1, so it is made VACANT for the swap.
-- =============================================================================
BEGIN;
UPDATE public.beds SET status = 'VACANT' WHERE id = '11111111-1111-1111-1111-11111111e007';
SELECT pg_temp.assert_eq((has_function_privilege('anon', 'public.swap_allocation_bed(uuid,uuid)', 'EXECUTE'))::int, 0,
  'SWAP: anon cannot execute swap_allocation_bed');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: anon is refused');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (own allocation)
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: a student cannot move themself to another bed');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: a parent cannot swap');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Admin B (other tenant)
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: another tenant''s admin cannot swap');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant A
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: an accountant cannot swap');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (Block A), default permissions
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: a warden without allocations_edit cannot swap');
RESET ROLE;
UPDATE public.role_assignments SET permissions = '{"allocations_edit": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000012' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden B (Block B) with allocations_edit
SELECT pg_temp.assert_sqlstate($sql$SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007')$sql$,
  '42501', 'SWAP: an out-of-scope (other block) warden cannot swap');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND bed_id = '11111111-1111-1111-1111-11111111e001'), 1,
  'SWAP: nothing moved after the refused calls');
ROLLBACK;

BEGIN;
UPDATE public.beds SET status = 'VACANT' WHERE id = '11111111-1111-1111-1111-11111111e007';
UPDATE public.role_assignments SET permissions = '{"allocations_edit": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (Block A) with allocations_edit
SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND bed_id = '11111111-1111-1111-1111-11111111e007'), 1,
  'SWAP: an in-scope warden with allocations_edit swaps the bed');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds
  WHERE (id = '11111111-1111-1111-1111-11111111e001' AND status = 'VACANT')
     OR (id = '11111111-1111-1111-1111-11111111e007' AND status = 'OCCUPIED')), 2,
  'SWAP: old bed VACANT, new bed OCCUPIED');
ROLLBACK;

BEGIN;
UPDATE public.beds SET status = 'VACANT' WHERE id = '11111111-1111-1111-1111-11111111e007';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT public.swap_allocation_bed('11111111-1111-1111-1111-1111111100a1','11111111-1111-1111-1111-11111111e007');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND bed_id = '11111111-1111-1111-1111-11111111e007'), 1,
  'SWAP: HOSTEL_ADMIN swaps the bed');
ROLLBACK;

-- =============================================================================
-- SECTION — fn_retry_failed_notifications lockdown + claim (20261208092800 §2)
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq(has_function_privilege('anon', 'public.fn_retry_failed_notifications()', 'EXECUTE')::int, 0,
  'RETRY: anon cannot execute the retry worker');
SELECT pg_temp.assert_eq(has_function_privilege('authenticated', 'public.fn_retry_failed_notifications()', 'EXECUTE')::int, 0,
  'RETRY: authenticated cannot execute the retry worker');
SELECT pg_temp.assert_eq(has_function_privilege('public', 'public.fn_retry_failed_notifications()', 'EXECUTE')::int, 0,
  'RETRY: PUBLIC cannot execute the retry worker');
SELECT pg_temp.assert_eq(has_function_privilege('service_role', 'public.fn_retry_failed_notifications()', 'EXECUTE')::int, 1,
  'RETRY: service_role can execute the retry worker');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_retry_failed_notifications()$sql$, '42501', 'RETRY: anon RPC refused');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_retry_failed_notifications()$sql$, '42501', 'RETRY: signed-in RPC refused');
RESET ROLE;

-- Claim: a retried row is leased (scheduled_for moves ahead), so the next run does not pick it again.
-- Runs as postgres, like the cron job (net.http_post is queued and rolled back with the transaction).
INSERT INTO public.notifications (id, tenant_id, property_id, recipient_user_id, event_type, channel, template_key,
                                  payload, status, scheduled_for, idempotency_key, created_at)
VALUES ('11111111-1111-1111-1111-11111111ae01', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '00000000-0000-0000-0000-000000000020', 'NOTICE_PUBLISHED', 'EMAIL', 'notice_new', '{}', 'FAILED',
        now() - interval '1 minute', 'sec-a:retry:1', now() - interval '1 hour');
SELECT pg_temp.assert_ge(public.fn_retry_failed_notifications(), 1, 'RETRY: the worker queues the eligible row');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE id = '11111111-1111-1111-1111-11111111ae01' AND status = 'FAILED' AND scheduled_for > now()), 1,
  'RETRY: the row is leased (still FAILED, scheduled_for in the future)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE id = '11111111-1111-1111-1111-11111111ae01' AND scheduled_for <= now()), 0,
  'RETRY: an overlapping run cannot select it again');
ROLLBACK;

-- =============================================================================
-- SECTION — complaints.resolved_by stamped by the database (20261208092800 §3)
-- =============================================================================
BEGIN;
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by)
VALUES ('11111111-1111-1111-1111-11111111cd01', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-SECA-0001', 'Resolver test', 'Student raised', 'OPEN', now() + interval '1 day', '00000000-0000-0000-0000-000000000020'),
       ('11111111-1111-1111-1111-11111111cd02', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-SECA-0002', 'Resolver test', 'Parent raised', 'OPEN', now() + interval '1 day', '00000000-0000-0000-0000-000000000040');

-- Student: cannot write resolved_by on their own complaint.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
DO $$
BEGIN
  UPDATE public.complaints SET resolved_by = '00000000-0000-0000-0000-000000000001'
   WHERE id = '11111111-1111-1111-1111-11111111cd01';
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'student resolved_by write rejected: %', SQLERRM;
END $$;
SELECT pg_temp.assert_throws($sql$UPDATE public.complaints SET created_by = '00000000-0000-0000-0000-000000000010'
   WHERE id = '11111111-1111-1111-1111-11111111cd01'$sql$, 'RSB: a student cannot rewrite created_by');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id = '11111111-1111-1111-1111-11111111cd01' AND resolved_by IS NULL), 1,
  'RSB: a student cannot set resolved_by on their own complaint');

-- Parent: same.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (raised cd02)
DO $$
BEGIN
  UPDATE public.complaints SET resolved_by = '00000000-0000-0000-0000-000000000001'
   WHERE id = '11111111-1111-1111-1111-11111111cd02';
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'parent resolved_by write rejected: %', SQLERRM;
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id = '11111111-1111-1111-1111-11111111cd02' AND resolved_by IS NULL), 1,
  'RSB: a parent cannot set resolved_by on a complaint they raised');

-- Warden: a resolved_by-only update does not change it.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (Block A)
UPDATE public.complaints SET resolved_by = '00000000-0000-0000-0000-000000000001'
 WHERE id = '11111111-1111-1111-1111-11111111cd01';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id = '11111111-1111-1111-1111-11111111cd01' AND resolved_by IS NULL), 1,
  'RSB: a warden cannot write resolved_by without resolving');

-- Warden resolves while claiming someone else resolved it: the database stamps the acting user.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
UPDATE public.complaints SET status = 'RESOLVED', resolution_summary = 'Fixed', resolved_by = '00000000-0000-0000-0000-000000000001'
 WHERE id = '11111111-1111-1111-1111-11111111cd01';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id = '11111111-1111-1111-1111-11111111cd01' AND status = 'RESOLVED'
    AND resolved_by = '00000000-0000-0000-0000-000000000011'), 1,
  'RSB: resolving stamps auth.uid(), not the value the client sent');

-- Owner sees "not support"; the label cannot be faked any more.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cd01')::int, 0,
  'RSB: a warden-resolved complaint is not labelled support');
RESET ROLE;
ROLLBACK;

-- Client INSERT cannot pre-fill resolved_by; the support label needs a real resolution.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (KYC verified in seed)
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, title, description, resolved_by)
VALUES ('11111111-1111-1111-1111-11111111cd03', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'Prefilled resolver', 'Should be cleared', '00000000-0000-0000-0000-000000000001');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints
  WHERE id = '11111111-1111-1111-1111-11111111cd03' AND resolved_by IS NULL), 1,
  'RSB: a client insert cannot pre-fill resolved_by');

-- Trusted fixture rows (postgres keeps resolved_by): OPEN with a resolver vs a real resolution.
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by, resolved_by, resolved_at, resolution_summary)
VALUES ('11111111-1111-1111-1111-11111111cd04', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-SECA-0004', 'Open with resolver', 'x', 'OPEN', now() + interval '1 day', '00000000-0000-0000-0000-000000000020',
        '00000000-0000-0000-0000-000000000001', NULL, NULL),
       ('11111111-1111-1111-1111-11111111cd05', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-SECA-0005', 'Resolved by support', 'x', 'RESOLVED', now() + interval '1 day', '00000000-0000-0000-0000-000000000020',
        '00000000-0000-0000-0000-000000000001', now(), 'Done');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cd04')::int, 0,
  'RSB: an unresolved complaint is never labelled support');
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cd05')::int, 1,
  'RSB: a complaint resolved by a super admin is labelled support');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000041'); -- Parent 02 (not linked to student 01)
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cd05')::int, 0,
  'RSB: a parent who cannot read the complaint gets false');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden B (Block B)
SELECT pg_temp.assert_eq(public.fn_complaint_resolved_by_support('11111111-1111-1111-1111-11111111cd05')::int, 0,
  'RSB: an out-of-scope warden gets false');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — advance_allocation_after_signing caller check (20261208092800 §4)
-- =============================================================================
BEGIN;
UPDATE public.allocations SET status = 'PENDING_AGREEMENT' WHERE id = '11111111-1111-1111-1111-1111111100a1';
INSERT INTO public.agreements (id, tenant_id, property_id, student_id, allocation_id, template_version, status,
                               signed_at, signed_by_user_id, signature_method)
VALUES ('11111111-1111-1111-1111-11111111ad01', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-1111111100a1', 'v1', 'SIGNED',
        now(), '00000000-0000-0000-0000-000000000020', 'CLICK_CONSENT');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Admin B, other tenant
SELECT pg_temp.assert_sqlstate($sql$SELECT public.advance_allocation_after_signing('11111111-1111-1111-1111-11111111ad01')$sql$,
  '42501', 'ADV: another tenant''s admin cannot advance the allocation');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02 (not the signer)
SELECT pg_temp.assert_sqlstate($sql$SELECT public.advance_allocation_after_signing('11111111-1111-1111-1111-11111111ad01')$sql$,
  '42501', 'ADV: another student cannot advance it');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.advance_allocation_after_signing('11111111-1111-1111-1111-11111111ad01')$sql$,
  '42501', 'ADV: anon cannot execute it');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND status = 'PENDING_AGREEMENT'), 1, 'ADV: nothing advanced yet');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (the signer)
SELECT public.advance_allocation_after_signing('11111111-1111-1111-1111-11111111ad01');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND status = 'PENDING_PAYMENT'), 1,
  'ADV: the signing student advances their allocation');
ROLLBACK;

BEGIN;
UPDATE public.allocations SET status = 'PENDING_AGREEMENT' WHERE id = '11111111-1111-1111-1111-1111111100a1';
INSERT INTO public.agreements (id, tenant_id, property_id, student_id, allocation_id, template_version, status,
                               signed_at, signed_by_user_id, signature_method)
VALUES ('11111111-1111-1111-1111-11111111ad02', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110001', '11111111-1111-1111-1111-1111111100a1', 'v1', 'SIGNED',
        now(), '00000000-0000-0000-0000-000000000020', 'CLICK_CONSENT');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT public.advance_allocation_after_signing('11111111-1111-1111-1111-11111111ad02');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a1' AND status = 'PENDING_PAYMENT'), 1,
  'ADV: the tenant''s admin may advance it');
ROLLBACK;

-- =============================================================================
-- SECTION — fn_provision_tenant grants + name bounds (20261208092800 §5)
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq(has_function_privilege('anon', 'public.fn_provision_tenant(text)', 'EXECUTE')::int, 0,
  'PROV: anon cannot execute fn_provision_tenant');
SELECT pg_temp.assert_eq(has_function_privilege('public', 'public.fn_provision_tenant(text)', 'EXECUTE')::int, 0,
  'PROV: PUBLIC cannot execute fn_provision_tenant');
SELECT pg_temp.assert_eq(has_function_privilege('authenticated', 'public.fn_provision_tenant(text)', 'EXECUTE')::int, 1,
  'PROV: signed-in users keep self-serve signup');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- no HOSTEL_ADMIN role
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_provision_tenant(' X ')$sql$, '22023', 'PROV: a 1-character name is refused');
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_provision_tenant(repeat('a', 121))$sql$, '22023', 'PROV: a 121-character name is refused');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_provision_tenant('  Sunrise Boys Hostel  ') WHERE NOT already_existed), 1,
  'PROV: a valid name provisions a tenant');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.tenants t
  JOIN public.role_assignments ra ON ra.tenant_id = t.id
  WHERE ra.user_id = '00000000-0000-0000-0000-000000000020' AND ra.role = 'HOSTEL_ADMIN'
    AND t.display_name = 'Sunrise Boys Hostel'), 1, 'PROV: the stored name is trimmed');
ROLLBACK;

-- =============================================================================
-- SECTION — rate_limits cleanup (20261208092800 §6)
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM cron.job WHERE jobname = 'rate-limits-cleanup'), 1,
  'RL: the cleanup job is scheduled');
SELECT pg_temp.assert_eq(has_function_privilege('authenticated', 'public.fn_cleanup_rate_limits()', 'EXECUTE')::int, 0,
  'RL: clients cannot run the cleanup');
SELECT pg_temp.assert_eq(has_function_privilege('anon', 'public.fn_cleanup_rate_limits()', 'EXECUTE')::int, 0,
  'RL: anon cannot run the cleanup');
INSERT INTO public.rate_limits (bucket_key, window_start, counter, expires_at)
VALUES ('sec-a:old', now() - interval '3 hours', 1, now() - interval '2 hours'),
       ('sec-a:recent', now() - interval '40 minutes', 1, now() - interval '30 minutes'),
       ('sec-a:live', now(), 1, now() + interval '10 minutes');
SELECT pg_temp.assert_ge(public.fn_cleanup_rate_limits(), 1, 'RL: the cleanup deletes expired rows');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.rate_limits WHERE bucket_key LIKE 'sec-a:%'), 2,
  'RL: rows expired less than an hour ago and live rows are kept');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.rate_limits WHERE bucket_key = 'sec-a:old'), 0,
  'RL: the row expired over an hour ago is gone');
ROLLBACK;

-- =============================================================================
-- SECTION — receipts bucket is read-only for clients (20261208092800 §7)
-- =============================================================================
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.buckets WHERE id = 'receipts'
  AND allowed_mime_types = ARRAY['text/html', 'application/pdf'] AND file_size_limit IS NOT NULL), 1,
  'RCPT: receipts bucket limited to HTML/PDF with a size limit');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
  AND policyname IN ('receipts_finance_write', 'receipts_finance_update', 'receipts_finance_delete')), 0,
  'RCPT: no client write policy on receipts');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/sec-a-receipt.html');
SET LOCAL storage.allow_delete_query = 'true';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant A
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/sec-a-receipt.html'), 1,
  'RCPT: finance staff can still read a receipt');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/forged.html')$sql$,
  '42501', 'RCPT: finance staff cannot plant a receipt file');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE storage.objects SET metadata = '{"forged":true}'
  WHERE bucket_id = 'receipts' AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/sec-a-receipt.html'$sql$), 0,
  'RCPT: finance staff cannot overwrite an issued receipt');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM storage.objects
  WHERE bucket_id = 'receipts' AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/sec-a-receipt.html'$sql$), 0,
  'RCPT: finance staff cannot delete an issued receipt');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN A
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM storage.objects
  WHERE bucket_id = 'receipts' AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/sec-a-receipt.html'$sql$), 0,
  'RCPT: an admin cannot delete an issued receipt either');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION — "kyc student self write" binds tenant + property (20261208092800 §8)
-- Student 01 = tenant A, property A1 (..a001), student ..0001.
-- =============================================================================
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(pg_temp.affected($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/1-own.jpg')$sql$), 1,
  'KYCW: a student uploads under their own tenant / property / student folder (web + mobile path shape)');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/students/11111111-1111-1111-1111-111111110001/PHOTO/2-other-tenant.jpg')$sql$,
  '42501', 'KYCW: a student cannot upload under another tenant''s folder');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a002/students/11111111-1111-1111-1111-111111110001/PHOTO/3-other-property.jpg')$sql$,
  '42501', 'KYCW: a student cannot upload under another property of their tenant');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110002/PHOTO/4-peer.jpg')$sql$,
  '42501', 'KYCW: a student cannot upload under a peer''s folder');
-- A malformed path is refused, but not always with 42501: INSERT checks every permissive policy OR'd
-- together, and the live "kyc/agreements admin all" policy casts segment [1] to uuid, so this
-- usually fails with 22P02 (invalid_text_representation). Only "is refused" is asserted.
SELECT pg_temp.assert_throws($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  'not-a-uuid/11111111-1111-1111-1111-11111111a001/students/not-a-uuid/PHOTO/5-bad.jpg')$sql$,
  'KYCW: a malformed path is refused');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000101'); -- Tenant B student
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES ('kyc-documents',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/students/11111111-1111-1111-1111-111111110001/PHOTO/6-cross.jpg')$sql$,
  '42501', 'KYCW: another tenant''s student cannot upload into tenant A');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- Workstream C (Edge Function support, migration 20261208093200_edge_support.sql)
-- Append to supabase/tests/rls_tests.sql (uses its helpers: pg_temp.assume, assume_anon, assert_eq,
-- assert_sqlstate; assume_service is re-declared here identically so the block is self-contained).
-- Fixtures (supabase/seed.sql): tenant A 1111..1111, property A1 1111..a001,
--   invoice e02 (student 0002, PARTIALLY_PAID), e03 (student 0003, alloc a3, OVERDUE, fee plan),
--   e04 (student 0004, alloc a4, ISSUED, fee plan), admin_A ..010, accountant_A ..013.
-- Every block is BEGIN ... ROLLBACK.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.assume_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','service_role',true);
  PERFORM set_config('request.jwt.claims', json_build_object('role','service_role')::text, true);
END $$;

-- Fixture: one open Razorpay order for an invoice, amount = its current balance.
CREATE OR REPLACE FUNCTION pg_temp.c_order(_invoice uuid, _ref text) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.payment_orders (tenant_id, property_id, student_id, invoice_id, created_by_user_id,
                                     provider, provider_order_ref, amount_paise, status, idempotency_key)
  SELECT i.tenant_id, i.property_id, i.student_id, i.id, '00000000-0000-0000-0000-000000000010',
         'razorpay', _ref, i.balance_paise, 'PENDING', 'test:' || _ref
    FROM public.invoices i WHERE i.id = _invoice
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- -----------------------------------------------------------------------------
-- C1. fn_record_gateway_payment: only the service role may call it
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN tenant A
SELECT pg_temp.assert_sqlstate(
  $$SELECT public.fn_record_gateway_payment('razorpay','order_x','pay_x',100,'UPI','{}'::jsonb)$$,
  '42501', 'admin cannot call fn_record_gateway_payment');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- student 01
SELECT pg_temp.assert_sqlstate(
  $$SELECT public.fn_record_gateway_payment('razorpay','order_x','pay_x',100,'UPI','{}'::jsonb)$$,
  '42501', 'student cannot call fn_record_gateway_payment');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate(
  $$SELECT public.fn_record_gateway_payment('razorpay','order_x','pay_x',100,'UPI','{}'::jsonb)$$,
  '42501', 'anon cannot call fn_record_gateway_payment');
RESET ROLE;
-- Internal helpers are not client-callable either.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_retry_notification(gen_random_uuid())$$, '42501',
  'admin cannot call fn_retry_notification');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_invoke_notify_dispatch()$$, '42501',
  'admin cannot call fn_invoke_notify_dispatch');
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_sweep_stuck_notifications()$$, '42501',
  'admin cannot call fn_sweep_stuck_notifications');
SELECT pg_temp.assert_sqlstate(
  $$SELECT public.fn_dispatch_notification('EMAIL','x','{}'::jsonb,'{}'::jsonb,'X','11111111-1111-1111-1111-111111111111',NULL,NULL)$$,
  '42501', 'admin cannot call fn_dispatch_notification');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($$SELECT public.fn_retry_notification(gen_random_uuid())$$, '42501',
  'anon cannot call fn_retry_notification');
RESET ROLE;
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C2. Normal capture: recorded once, invoice settled, order PAID, allocation activated; a redelivery
--     is a DUPLICATE and inserts nothing
-- -----------------------------------------------------------------------------
BEGIN;
UPDATE public.allocations SET status = 'PENDING_PAYMENT' WHERE id = '11111111-1111-1111-1111-1111111100a4';
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e04', 'order_c2');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_record_gateway_payment('razorpay', 'order_c2', 'pay_c2',
     (SELECT balance_paise FROM public.invoices WHERE id = '11111111-1111-1111-1111-111111110e04'),
     'UPI', '{"id":"pay_c2"}'::jsonb) AS r) s
    WHERE s.r ->> 'outcome' = 'RECORDED' AND s.r -> 'needs_reconciliation' = 'false'::jsonb
      AND s.r -> 'allocation_activated' = 'true'::jsonb),
  1, 'capture recorded without reconciliation flag, allocation activated');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_record_gateway_payment('razorpay', 'order_c2', 'pay_c2',
     1115000, 'UPI', '{"id":"pay_c2"}'::jsonb) AS r) s
    WHERE s.r ->> 'outcome' = 'DUPLICATE'),
  1, 'redelivered capture is a DUPLICATE');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE provider = 'razorpay' AND provider_payment_ref = 'pay_c2'),
  1, 'exactly one payment row for the gateway payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE id = '11111111-1111-1111-1111-111111110e04' AND status = 'PAID' AND balance_paise = 0),
  1, 'invoice settled by the capture');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders WHERE provider_order_ref = 'order_c2' AND status = 'PAID'),
  1, 'order marked PAID');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id = '11111111-1111-1111-1111-1111111100a4' AND status = 'ACTIVE'),
  1, 'pending allocation activated by the first payment');
-- Unknown order: nothing recorded.
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_record_gateway_payment('razorpay', 'order_unknown', 'pay_unknown',
     100, 'UPI', '{}'::jsonb) AS r) s WHERE s.r ->> 'outcome' = 'ORDER_NOT_FOUND'),
  1, 'unknown order reports ORDER_NOT_FOUND');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE provider_payment_ref = 'pay_unknown'),
  0, 'nothing recorded for an unknown order');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C3. Stale checkout: cash recorded while the student had Razorpay open. The cash payment cancels the
--     open order; the late capture is still recorded and flagged (exceeds_balance) for staff
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e02', 'order_c3');
INSERT INTO public.payments (tenant_id, property_id, student_id, invoice_id, payment_number, mode,
                             amount_paise, status, paid_at, recorded_by)
SELECT tenant_id, property_id, student_id, id, '', 'CASH', 100000, 'CAPTURED', now(),
       '00000000-0000-0000-0000-000000000013'
  FROM public.invoices WHERE id = '11111111-1111-1111-1111-111111110e02';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders WHERE provider_order_ref = 'order_c3' AND status = 'CANCELLED'),
  1, 'cash payment cancels the open checkout order');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_record_gateway_payment('razorpay', 'order_c3', 'pay_c3',
     (SELECT amount_paise FROM public.payment_orders WHERE provider_order_ref = 'order_c3'),
     'CARD', '{"id":"pay_c3"}'::jsonb) AS r) s
    WHERE s.r ->> 'outcome' = 'RECORDED' AND s.r ->> 'reason' = 'exceeds_balance'
      AND (s.r ->> 'overpaid_paise')::bigint = 100000),
  1, 'late capture recorded and flagged exceeds_balance by the cash amount');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
                           WHERE provider_payment_ref = 'pay_c3'
                             AND metadata -> 'needs_reconciliation' = 'true'::jsonb
                             AND (metadata ->> 'overpaid_paise')::bigint = 100000),
  1, 'payment carries the reconciliation flag');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs a
                            JOIN public.payments p ON p.id = a.entity_id
                           WHERE p.provider_payment_ref = 'pay_c3' AND a.action = 'PAYMENT_NEEDS_RECONCILIATION'),
  1, 'audit row written for the flagged payment');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.notifications n
                            JOIN public.payments p ON n.payload ->> 'payment_id' = p.id::text
                           WHERE p.provider_payment_ref = 'pay_c3' AND n.event_type = 'PAYMENT_NEEDS_RECONCILIATION'
                             AND n.tenant_id = '11111111-1111-1111-1111-111111111111'),
  1, 'tenant A finance staff notified in-app');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications n
                            JOIN public.payments p ON n.payload ->> 'payment_id' = p.id::text
                           WHERE p.provider_payment_ref = 'pay_c3' AND n.event_type = 'PAYMENT_NEEDS_RECONCILIATION'
                             AND n.recipient_user_id = '00000000-0000-0000-0000-000000000100'),
  0, 'tenant B admin is not notified');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C4. Voided invoice: voiding cancels the open order; a late capture is recorded and flagged
--     (invoice_not_payable) and never activates the pending allocation
-- -----------------------------------------------------------------------------
BEGIN;
UPDATE public.allocations SET status = 'PENDING_PAYMENT' WHERE id = '11111111-1111-1111-1111-1111111100a3';
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e03', 'order_c4');
UPDATE public.invoices SET status = 'VOID', voided_at = now(), void_reason = 'test'
 WHERE id = '11111111-1111-1111-1111-111111110e03';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders WHERE provider_order_ref = 'order_c4' AND status = 'CANCELLED'),
  1, 'voiding the invoice cancels its open order');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_record_gateway_payment('razorpay', 'order_c4', 'pay_c4',
     (SELECT amount_paise FROM public.payment_orders WHERE provider_order_ref = 'order_c4'),
     'UPI', '{}'::jsonb) AS r) s
    WHERE s.r ->> 'outcome' = 'RECORDED' AND s.r ->> 'reason' = 'invoice_not_payable'
      AND s.r -> 'allocation_activated' = 'false'::jsonb),
  1, 'capture on a VOID invoice recorded and flagged, no activation');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id = '11111111-1111-1111-1111-1111111100a3' AND status = 'PENDING_PAYMENT'),
  1, 'allocation stays PENDING_PAYMENT after paying a voided invoice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE id = '11111111-1111-1111-1111-111111110e03' AND status = 'VOID'),
  1, 'voided invoice stays VOID');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C5. Notification outbox: the 11th+ external send of a transaction is queued (idempotent);
--     retries are queued once per row and lease window
-- -----------------------------------------------------------------------------
-- 13 calls in one transaction: 1..10 go direct (pg_net), 11..13 are queued; call 13 repeats call 12's
-- recipient + reference, so it hits the same idempotency key.
BEGIN;
DO $$
BEGIN
  FOR i IN 1..13 LOOP
    PERFORM public.fn_dispatch_notification('EMAIL', 'notice_broadcast',
      jsonb_build_object('email', 'c5b-' || LEAST(i, 12) || '@example.com'), '{}'::jsonb,
      'NOTICE_PUBLISHED', '11111111-1111-1111-1111-111111111111',
      '11111111-1111-1111-1111-11111111a001', 'c5b-ref');
  END LOOP;
END $$;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs
                           WHERE job_type = 'NOTIFY_EXTERNAL' AND payload -> 'body' ->> 'referenceId' = 'c5b-ref'),
  2, 'calls 11 and 12 queued; call 13 (same recipient as 12) deduped');
INSERT INTO public.notifications (id, tenant_id, property_id, recipient_email, event_type, channel,
                                  template_key, status, idempotency_key)
VALUES ('cccccccc-0000-0000-0000-0000000000c5', '11111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-11111111a001', 'c5-retry@example.com', 'NOTICE_PUBLISHED', 'EMAIL',
        'notice_broadcast', 'FAILED', 'c5-retry');
SELECT public.fn_retry_notification('cccccccc-0000-0000-0000-0000000000c5');
SELECT public.fn_retry_notification('cccccccc-0000-0000-0000-0000000000c5');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.background_jobs
                           WHERE job_type = 'NOTIFY_EXTERNAL' AND payload ->> 'kind' = 'retry'
                             AND payload ->> 'notification_id' = 'cccccccc-0000-0000-0000-0000000000c5'),
  1, 'retry queued once per row and lease window');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C6. Push priority: critical gate pushes are claimed before notice broadcasts
-- -----------------------------------------------------------------------------
BEGIN;
INSERT INTO public.notifications (id, tenant_id, recipient_user_id, event_type, channel, template_key,
                                  status, idempotency_key)
VALUES ('cccccccc-0000-0000-0000-0000000000c6', '11111111-1111-1111-1111-111111111111',
        '00000000-0000-0000-0000-000000000040', 'GATE_EVENT', 'IN_APP', 'gate_event', 'DELIVERED', 'c6-gate'),
       ('cccccccc-0000-0000-0000-0000000000c7', '11111111-1111-1111-1111-111111111111',
        '00000000-0000-0000-0000-000000000040', 'NOTICE_PUBLISHED', 'IN_APP', 'notice_broadcast', 'DELIVERED', 'c6-notice');
INSERT INTO public.background_jobs (tenant_id, job_type, payload, priority, idempotency_key)
VALUES ('11111111-1111-1111-1111-111111111111', 'PUSH_NOTIFICATION',
        '{"notification_id":"cccccccc-0000-0000-0000-0000000000c6"}', 3, 'c6:gate'),
       ('11111111-1111-1111-1111-111111111111', 'PUSH_NOTIFICATION',
        '{"notification_id":"cccccccc-0000-0000-0000-0000000000c7"}', 3, 'c6:notice')
ON CONFLICT (job_type, idempotency_key) DO NOTHING;
SELECT pg_temp.assert_eq((SELECT priority FROM public.background_jobs WHERE idempotency_key = 'c6:gate'),
  1, 'GATE_EVENT push job gets priority 1');
SELECT pg_temp.assert_eq((SELECT priority FROM public.background_jobs WHERE idempotency_key = 'c6:notice'),
  3, 'notice push job keeps priority 3');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C7. Stuck PENDING sweep: an email left PENDING by a killed worker becomes FAILED (retryable)
-- -----------------------------------------------------------------------------
BEGIN;
INSERT INTO public.notifications (id, tenant_id, recipient_email, event_type, channel, template_key,
                                  status, scheduled_for, created_at, idempotency_key)
VALUES ('cccccccc-0000-0000-0000-0000000000c8', '11111111-1111-1111-1111-111111111111',
        'c7@example.com', 'NOTICE_PUBLISHED', 'EMAIL', 'notice_broadcast', 'PENDING',
        now() - interval '1 hour', now() - interval '1 hour', 'c7-stuck'),
       ('cccccccc-0000-0000-0000-0000000000c9', '11111111-1111-1111-1111-111111111111',
        'c7b@example.com', 'NOTICE_PUBLISHED', 'EMAIL', 'notice_broadcast', 'PENDING',
        now(), now(), 'c7-fresh');
INSERT INTO public.notification_attempts (notification_id, attempt_number, provider, status, attempted_at)
VALUES ('cccccccc-0000-0000-0000-0000000000c8', 1, 'resend', 'STARTED', now() - interval '1 hour');
SELECT pg_temp.assume_service();
SELECT public.fn_sweep_stuck_notifications();
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE id = 'cccccccc-0000-0000-0000-0000000000c8' AND status = 'FAILED'),
  1, 'stuck PENDING email is now FAILED');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notification_attempts WHERE notification_id = 'cccccccc-0000-0000-0000-0000000000c8' AND status = 'FAILED' AND error_code = 'TIMEOUT'),
  1, 'its open attempt is closed as TIMEOUT');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications WHERE id = 'cccccccc-0000-0000-0000-0000000000c9' AND status = 'PENDING'),
  1, 'a fresh PENDING email is left alone');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C8. Cancelling an order retires its idempotency key, so create-order can open a fresh order for the
--     same invoice + balance later (UNIQUE (tenant_id, idempotency_key) would otherwise raise 23505)
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e02', 'order_c8');
INSERT INTO public.payments (tenant_id, property_id, student_id, invoice_id, payment_number, mode,
                             amount_paise, status, paid_at, recorded_by)
SELECT tenant_id, property_id, student_id, id, '', 'CASH', 100000, 'CAPTURED', now(),
       '00000000-0000-0000-0000-000000000013'
  FROM public.invoices WHERE id = '11111111-1111-1111-1111-111111110e02';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders
                           WHERE provider_order_ref = 'order_c8' AND status = 'CANCELLED'
                             AND idempotency_key = 'test:order_c8:cancelled:' || id::text),
  1, 'cancelled order has its idempotency key retired');
-- The original key is free again: a new open order with it inserts cleanly.
INSERT INTO public.payment_orders (tenant_id, property_id, student_id, invoice_id, created_by_user_id,
                                   provider, provider_order_ref, amount_paise, status, idempotency_key)
SELECT i.tenant_id, i.property_id, i.student_id, i.id, '00000000-0000-0000-0000-000000000010',
       'razorpay', 'order_c8b', 100, 'PENDING', 'test:order_c8'
  FROM public.invoices i WHERE i.id = '11111111-1111-1111-1111-111111110e02';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders WHERE idempotency_key = 'test:order_c8'),
  1, 'original key reusable after cancel');
-- Voiding retires the key too.
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e04', 'order_c8v');
UPDATE public.invoices SET status = 'VOID', voided_at = now(), void_reason = 'test'
 WHERE id = '11111111-1111-1111-1111-111111110e04';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders
                           WHERE provider_order_ref = 'order_c8v' AND status = 'CANCELLED'
                             AND idempotency_key LIKE 'test:order_c8v:cancelled:%'),
  1, 'void retires the cancelled order key');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C9. fn_payment_capture_health: service role only; reports FAILED / stuck razorpay webhook events and
--     PAID orders that have no payments row
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN tenant A
SELECT pg_temp.assert_sqlstate($$SELECT * FROM public.fn_payment_capture_health(7)$$, '42501',
  'admin cannot call fn_payment_capture_health');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($$SELECT * FROM public.fn_payment_capture_health(7)$$, '42501',
  'anon cannot call fn_payment_capture_health');
RESET ROLE;
INSERT INTO public.webhook_events (provider, event_id, event_type, status, error, received_at)
VALUES ('razorpay', 'pay_c9f:payment.captured', 'payment.captured', 'FAILED', 'boom', now()),
       ('razorpay', 'pay_c9s:payment.captured', 'payment.captured', 'RECEIVED', NULL, now() - interval '1 hour'),
       ('razorpay', 'pay_c9r:payment.captured', 'payment.captured', 'RECEIVED', NULL, now());
SELECT pg_temp.c_order('11111111-1111-1111-1111-111111110e02', 'order_c9');
UPDATE public.payment_orders SET status = 'PAID' WHERE provider_order_ref = 'order_c9';
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_payment_capture_health(7)
                           WHERE kind = 'WEBHOOK_FAILED' AND ref = 'pay_c9f:payment.captured'),
  1, 'FAILED webhook event reported');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_payment_capture_health(7)
                           WHERE kind = 'WEBHOOK_STUCK' AND ref IN ('pay_c9s:payment.captured', 'pay_c9r:payment.captured')),
  1, 'only the old RECEIVED event is reported as stuck');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_payment_capture_health(7)
                           WHERE kind = 'ORDER_PAID_NO_PAYMENT' AND ref = 'order_c9'),
  1, 'PAID order without a payments row reported');
SELECT public.fn_record_gateway_payment('razorpay', 'order_c9', 'pay_c9',
  (SELECT amount_paise FROM public.payment_orders WHERE provider_order_ref = 'order_c9'), 'UPI', '{}'::jsonb);
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_payment_capture_health(7)
                           WHERE kind = 'ORDER_PAID_NO_PAYMENT' AND ref = 'order_c9'),
  0, 'order no longer reported once its payment is recorded');
RESET ROLE;
ROLLBACK;

-- -----------------------------------------------------------------------------
-- C10. notify-dispatch single flight: no new drain is requested while a drain's claimed jobs are still
--      PROCESSING (locked in the last 2 minutes). Runs as postgres (the cron owner). Meaningful when the
--      Vault secret INTERNAL_FUNCTION_SECRET exists (without it no request is ever queued).
-- -----------------------------------------------------------------------------
BEGIN;
INSERT INTO public.background_jobs (tenant_id, property_id, job_type, payload, status, run_after,
                                    locked_at, locked_by, attempt_count, idempotency_key)
VALUES ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001', 'NOTIFY_EXTERNAL',
        '{"kind":"retry","notification_id":"cccccccc-0000-0000-0000-0000000000ca"}'::jsonb, 'PENDING',
        now() - interval '1 minute', NULL, NULL, 0, 'c10-due'),
       ('11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001', 'NOTIFY_EXTERNAL',
        '{"kind":"retry","notification_id":"cccccccc-0000-0000-0000-0000000000cb"}'::jsonb, 'PROCESSING',
        now() - interval '1 minute', now() - interval '30 seconds', 'notify-dispatch:test', 1, 'c10-running');
CREATE TEMP TABLE c10_before ON COMMIT DROP AS SELECT count(*) AS n FROM net.http_request_queue;
SELECT public.fn_invoke_notify_dispatch();
SELECT pg_temp.assert_eq((SELECT count(*) FROM net.http_request_queue) - (SELECT n FROM c10_before),
  0, 'a running drain blocks the next tick');
UPDATE public.background_jobs SET locked_at = now() - interval '5 minutes' WHERE idempotency_key = 'c10-running';
SELECT public.fn_invoke_notify_dispatch();
SELECT pg_temp.assert_ge((SELECT count(*) FROM net.http_request_queue) - (SELECT n FROM c10_before),
  CASE WHEN EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'INTERNAL_FUNCTION_SECRET') THEN 1 ELSE 0 END,
  'an old (crashed) lock no longer blocks the drain');
ROLLBACK;

-- =============================================================================
-- D1 / RT1: in-app inbox via Broadcast from Database
-- (migration 20261208093000_notifications_broadcast.sql).
-- Uses the helpers defined at the top of supabase/tests/rls_tests.sql (pg_temp.assume, assume_anon,
-- assume_service, assert_eq, assert_ge, assert_sqlstate) and the seed fixtures:
--   tenant A = 11111111-1111-1111-1111-111111111111
--   student_01 profile = ..020 ; student_02 profile = ..021 ; admin_A = ..010
--
-- realtime.messages is partitioned by day and Realtime creates the partitions; on a bare local
-- database there may be none for today, in which case realtime.send() only raises a WARNING. Blocks
-- that need a stored message check for that first and skip (NOTICE) instead of failing.
-- =============================================================================

-- 0) Catalog: capability, trigger, function privileges, policy shape.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'RT1'), 1,
  'RT1: capability registered');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_trigger
                           WHERE tgrelid = 'public.notifications'::regclass
                             AND tgname = 'trg_notifications_broadcast' AND NOT tgisinternal), 1,
  'RT1: broadcast trigger exists on notifications');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                           WHERE n.nspname = 'private' AND p.proname = 'fn_notifications_broadcast'
                             AND p.prosecdef
                             AND p.proconfig @> ARRAY['search_path=""']), 1,
  'RT1: trigger function is SECURITY DEFINER in private with an empty search_path');
SELECT pg_temp.assert_eq(
  (has_function_privilege('anon', 'private.fn_notifications_broadcast()', 'EXECUTE')::int
 + has_function_privilege('authenticated', 'private.fn_notifications_broadcast()', 'EXECUTE')::int)::bigint, 0,
  'RT1: anon / authenticated cannot execute the trigger function');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policy
                           WHERE polrelid = 'realtime.messages'::regclass
                             AND polname = 'rt1 user inbox topic receive' AND polcmd = 'r'), 1,
  'RT1: receive (SELECT) policy on realtime.messages');
-- No client may publish on a private topic: no INSERT/ALL policy for anon/authenticated.
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policy p
                           WHERE p.polrelid = 'realtime.messages'::regclass
                             AND p.polcmd IN ('a', '*')
                             AND (p.polroles && ARRAY[(SELECT oid FROM pg_roles WHERE rolname = 'authenticated'),
                                                      (SELECT oid FROM pg_roles WHERE rolname = 'anon'), 0::oid])), 0,
  'RT1: no INSERT policy on realtime.messages for clients');
ROLLBACK;

-- 1) Trigger: IN_APP insert -> one ids-only message on user:<recipient>; other channels -> none;
--    read_at change -> op UPDATE; status-only / unchanged read_at updates -> none.
BEGIN;
DO $$
DECLARE
  v_id uuid;
  v_sms uuid;
  v_msg jsonb;
  v_n bigint;
  v_can_store boolean := true;
BEGIN
  -- Can this database store a broadcast message today (partition present)?
  BEGIN
    INSERT INTO realtime.messages (topic, extension, event, payload, private)
    VALUES ('rt1:probe', 'broadcast', 'probe', '{}'::jsonb, true);
    DELETE FROM realtime.messages WHERE topic = 'rt1:probe';
  EXCEPTION WHEN OTHERS THEN
    v_can_store := false;
  END;
  IF NOT v_can_store THEN
    RAISE NOTICE 'SKIP [RT1 trigger]: realtime.messages has no partition for today (%).', now()::date;
    RETURN;
  END IF;

  INSERT INTO public.notifications (tenant_id, recipient_user_id, recipient_phone, event_type, channel, template_key,
                                    payload, status, idempotency_key)
  VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000020', '+919999999999',
          'COMPLAINT_RESOLVED', 'IN_APP', 'rt1_test',
          jsonb_build_object('complaint_id', '11111111-1111-1111-1111-1111111100c1',
                             'resolved_by_label', 'Some Warden', 'student_name', 'Private Name'),
          'DELIVERED', 'rt1:t:1')
  RETURNING id INTO v_id;

  SELECT count(*) INTO v_n FROM realtime.messages
   WHERE topic = 'user:00000000-0000-0000-0000-000000000020' AND event = 'notification'
     AND payload ->> 'id' = v_id::text;
  PERFORM pg_temp.assert_eq(v_n, 1, 'RT1: IN_APP insert sends one message to the recipient topic');

  SELECT payload INTO v_msg FROM realtime.messages
   WHERE topic = 'user:00000000-0000-0000-0000-000000000020' AND payload ->> 'id' = v_id::text;
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM jsonb_object_keys(v_msg) k
                              WHERE k NOT IN ('id', 'event_type', 'op', 'complaint_id')), 0,
    'RT1: payload carries ids only (no PII / no notification payload)');
  PERFORM pg_temp.assert_eq(((v_msg ->> 'op') = 'INSERT')::int::bigint, 1, 'RT1: op = INSERT');
  PERFORM pg_temp.assert_eq(((v_msg ->> 'event_type') = 'COMPLAINT_RESOLVED')::int::bigint, 1, 'RT1: event_type passed through');
  PERFORM pg_temp.assert_eq(((v_msg ->> 'complaint_id') = '11111111-1111-1111-1111-1111111100c1')::int::bigint, 1,
    'RT1: complaint_id passed through');
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM realtime.messages
                              WHERE payload ->> 'id' = v_id::text
                                AND topic <> 'user:00000000-0000-0000-0000-000000000020'), 0,
    'RT1: no message on any other topic');

  -- Non in-app rows never broadcast.
  INSERT INTO public.notifications (tenant_id, recipient_user_id, recipient_phone, event_type, channel, template_key,
                                    status, idempotency_key)
  VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000020', '+919999999999',
          'COMPLAINT_RESOLVED', 'SMS', 'rt1_test', 'PENDING', 'rt1:t:2')
  RETURNING id INTO v_sms;
  UPDATE public.notifications SET status = 'SENT', read_at = now() WHERE id = v_sms;
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM realtime.messages WHERE payload ->> 'id' = v_sms::text), 0,
    'RT1: SMS rows (insert and update) never broadcast');

  -- Status-only update and unchanged read_at: no message.
  UPDATE public.notifications SET delivered_at = now() WHERE id = v_id;
  UPDATE public.notifications SET read_at = read_at WHERE id = v_id;
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM realtime.messages WHERE payload ->> 'id' = v_id::text), 1,
    'RT1: updates that do not change read_at send nothing');

  -- read_at change (another tab / device read it): op UPDATE.
  UPDATE public.notifications SET read_at = now() WHERE id = v_id;
  PERFORM pg_temp.assert_eq((SELECT count(*) FROM realtime.messages
                              WHERE payload ->> 'id' = v_id::text AND payload ->> 'op' = 'UPDATE'), 1,
    'RT1: read_at change sends op UPDATE');
END $$;
ROLLBACK;

-- 2) A failing broadcast never fails the notification write (realtime.send downgrades to WARNING and
--    the trigger skips the send if realtime.send is absent): an IN_APP insert with a recipient always succeeds.
BEGIN;
SELECT pg_temp.assert_eq(pg_temp.affected($sql$
  INSERT INTO public.notifications (tenant_id, recipient_user_id, event_type, channel, template_key, status, idempotency_key)
  VALUES ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000021', 'RT1_TEST', 'IN_APP',
          'rt1_test', 'DELIVERED', 'rt1:t:3')$sql$), 1,
  'RT1: notification insert succeeds with the broadcast trigger');
ROLLBACK;

-- 3) Policy: a user may receive only its own topic; anon receives nothing; clients cannot publish.
BEGIN;
DO $$
DECLARE
  v_can_store boolean := true;
BEGIN
  BEGIN
    INSERT INTO realtime.messages (topic, extension, event, payload, private)
    VALUES ('user:00000000-0000-0000-0000-000000000020', 'broadcast', 'notification', '{"id":"probe"}'::jsonb, true),
           ('user:00000000-0000-0000-0000-000000000021', 'broadcast', 'notification', '{"id":"probe"}'::jsonb, true);
  EXCEPTION WHEN OTHERS THEN
    v_can_store := false;
  END;
  IF NOT v_can_store THEN
    RAISE NOTICE 'SKIP [RT1 policy]: realtime.messages has no partition for today (%).', now()::date;
  END IF;
  PERFORM set_config('rt1.can_store', v_can_store::text, true);
END $$;

-- Own topic: visible (join authorised).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT set_config('realtime.topic', 'user:00000000-0000-0000-0000-000000000020', true);
SELECT pg_temp.assert_eq(
  CASE WHEN current_setting('rt1.can_store') = 'true'
       THEN (SELECT count(*) FROM realtime.messages
              WHERE topic = 'user:00000000-0000-0000-0000-000000000020' AND extension = 'broadcast')
       ELSE 1 END,
  1, 'RT1: student_01 can receive its own user topic');

-- Another user's topic (same tenant): denied.
SELECT set_config('realtime.topic', 'user:00000000-0000-0000-0000-000000000021', true);
SELECT pg_temp.assert_eq((SELECT count(*) FROM realtime.messages
                           WHERE topic = 'user:00000000-0000-0000-0000-000000000021'), 0,
  'RT1: student_01 cannot receive student_02''s topic');

-- Topic spoofing: asking for its own topic name while the joined topic is someone else's: denied.
SELECT pg_temp.assert_eq((SELECT count(*) FROM realtime.messages
                           WHERE topic = 'user:00000000-0000-0000-0000-000000000020'), 0,
  'RT1: rows are only visible when the joined topic is the caller''s own');

-- Clients cannot publish on a private topic (no INSERT policy).
SELECT set_config('realtime.topic', 'user:00000000-0000-0000-0000-000000000020', true);
SELECT pg_temp.assert_sqlstate($sql$
  INSERT INTO realtime.messages (topic, extension, event, payload, private)
  VALUES ('user:00000000-0000-0000-0000-000000000020', 'broadcast', 'notification', '{}'::jsonb, true)$sql$,
  '42501', 'RT1: authenticated cannot publish to its own private topic');
SELECT pg_temp.assert_sqlstate($sql$
  INSERT INTO realtime.messages (topic, extension, event, payload, private)
  VALUES ('user:00000000-0000-0000-0000-000000000021', 'broadcast', 'notification', '{}'::jsonb, true)$sql$,
  '42501', 'RT1: authenticated cannot publish to another user''s private topic');

-- Cross-tenant user (Tenant B admin) cannot receive a Tenant A user's topic.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100');
SELECT set_config('realtime.topic', 'user:00000000-0000-0000-0000-000000000020', true);
SELECT pg_temp.assert_eq((SELECT count(*) FROM realtime.messages), 0,
  'RT1: Tenant B admin cannot receive a Tenant A user topic');

-- Anon: nothing.
SELECT pg_temp.assume_anon();
SELECT set_config('realtime.topic', 'user:00000000-0000-0000-0000-000000000020', true);
SELECT pg_temp.assert_eq((SELECT count(*) FROM realtime.messages), 0, 'RT1: anon receives nothing');
ROLLBACK;

-- =============================================================================
-- D2: web query RPCs (20261208093100_web_query_rpcs.sql)
--   fn_pending_role_hint, fn_collection_totals, fn_my_attendance_scope, fn_attendance_day_roster (9-arg),
--   fn_attendance_daily_counts, fn_my_conversations, phone indexes.
-- Append after the B24 section of supabase/tests/rls_tests.sql: uses pg_temp.assume / assume_anon /
-- assume_service / assert_eq / assert_ge / assert_sqlstate / assert_hint / b_rpc_users defined above.
-- Fixture rows are inserted as the superuser inside each transaction and rolled back.
-- =============================================================================

-- ---------- D2: indexes exist ----------
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'
  AND indexname IN ('idx_guardians_phone_norm', 'idx_students_phone_norm', 'idx_payments_property_paid_at')),
  3, 'D2: phone + payments indexes exist');
ROLLBACK;

-- ---------- D2: fn_pending_role_hint ----------
BEGIN;
UPDATE public.students SET phone = '+919990000001' WHERE id = '11111111-1111-1111-1111-111111110001';
UPDATE public.guardians SET phone = '+919990000002' WHERE id = '11111111-1111-1111-1111-11111111d002';
INSERT INTO auth.users (id, email, phone, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000d2a01', 'd2.student@hostylia.test', '919990000001', '{}'),
  ('00000000-0000-0000-0000-0000000d2a02', 'd2.parent@hostylia.test', '919990000002', '{}'),
  ('00000000-0000-0000-0000-0000000d2a03', 'd2.nobody@hostylia.test', '919990000003', '{}');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((SELECT CASE public.fn_pending_role_hint('00000000-0000-0000-0000-0000000d2a01')
  WHEN 'student' THEN 1 ELSE 0 END)::bigint, 1, 'D2: phone of a student row -> student');
SELECT pg_temp.assert_eq((SELECT CASE public.fn_pending_role_hint('00000000-0000-0000-0000-0000000d2a02')
  WHEN 'parent' THEN 1 ELSE 0 END)::bigint, 1, 'D2: phone of a guardian row -> parent');
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT public.fn_pending_role_hint('00000000-0000-0000-0000-0000000d2a03') AS h) x
  WHERE x.h IS NULL), 1, 'D2: unknown phone -> NULL');
-- Clients cannot call it at all (service_role only), not even about themselves.
SELECT pg_temp.assume('00000000-0000-0000-0000-0000000d2a01');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_pending_role_hint('00000000-0000-0000-0000-0000000d2a02')$sql$,
  '42501', 'D2: authenticated cannot call fn_pending_role_hint');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_pending_role_hint('00000000-0000-0000-0000-0000000d2a01')$sql$,
  '42501', 'D2: anon cannot call fn_pending_role_hint');
RESET ROLE;
ROLLBACK;

-- ---------- D2: fn_collection_totals ----------
BEGIN;
-- A simulated capture is never counted; a FAILED payment is never counted.
INSERT INTO public.payments (id, tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise,
                             status, provider, paid_at, recorded_by) VALUES
  ('11111111-1111-1111-1111-1111d2a0af01','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   '11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-111111110e02','PMT-D2-SIM','UPI', 777,'CAPTURED',
   'simulated', now() - interval '1 hour','00000000-0000-0000-0000-000000000013'),
  ('11111111-1111-1111-1111-1111d2a0af02','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   '11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-111111110e02','PMT-D2-TODAY','CASH', 1234,'CAPTURED',
   NULL, now() - interval '1 minute','00000000-0000-0000-0000-000000000013');
SELECT set_config('d2.expect_month', (SELECT coalesce(sum(amount_paise), 0)::text FROM public.payments
  WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND status = 'CAPTURED'
    AND (provider IS NULL OR provider <> 'simulated') AND paid_at >= now() - interval '40 days'), true);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_eq((SELECT month_paise FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001',
  now() - interval '1 hour', now() - interval '40 days', now() - interval '40 days')),
  current_setting('d2.expect_month')::bigint, 'D2: admin month total = exact paise sum of captured, non-simulated');
SELECT pg_temp.assert_eq((SELECT today_paise FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001',
  now() - interval '1 hour', now() - interval '40 days', now() - interval '40 days')),
  1234, 'D2: today total excludes the simulated capture');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant A
SELECT pg_temp.assert_eq((SELECT month_paise FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001',
  now() - interval '1 hour', now() - interval '40 days', now() - interval '40 days')),
  current_setting('d2.expect_month')::bigint, 'D2: accountant sees the same total');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_eq((SELECT month_paise FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001',
  now() - interval '1 hour', now() - interval '40 days', now() - interval '40 days')),
  0, 'D2: cross-tenant admin sums nothing (payments RLS)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (no payments_view)
SELECT pg_temp.assert_eq((SELECT month_paise FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001',
  now() - interval '1 hour', now() - interval '40 days', now() - interval '40 days')),
  (SELECT coalesce(sum(amount_paise), 0) FROM public.payments WHERE property_id = '11111111-1111-1111-1111-11111111a001'
     AND status = 'CAPTURED' AND (provider IS NULL OR provider <> 'simulated') AND paid_at >= now() - interval '40 days'),
  'D2: a warden gets exactly what a direct payments read gives them');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_collection_totals('11111111-1111-1111-1111-11111111a001', now(), now(), now())$sql$,
  '42501', 'D2: anon cannot call fn_collection_totals');
RESET ROLE;
ROLLBACK;

-- ---------- D2: fn_my_attendance_scope ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_eq(((public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->>'is_admin')::boolean)::int,
  1, 'D2: admin scope is_admin');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Block A only
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'blocks') b
  WHERE b->>'id' = '11111111-1111-1111-1111-11111111b001' AND (b->>'view')::boolean), 1, 'D2: block warden can view own block');
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'blocks') b
  WHERE b->>'id' = '11111111-1111-1111-1111-11111111b002' AND (b->>'view')::boolean), 0, 'D2: block warden cannot view the other block');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq(jsonb_array_length(public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'blocks'),
  0, 'D2: a student learns no block ids');
SELECT pg_temp.assert_eq(((public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'unassigned'->>'view')::boolean)::int,
  0, 'D2: a student has no attendance view right');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_eq(((public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->>'is_admin')::boolean)::int
  + jsonb_array_length(public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'blocks'),
  0, 'D2: cross-tenant admin has no rights and learns no block ids');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')$sql$,
  '42501', 'D2: anon cannot call fn_my_attendance_scope');
RESET ROLE;
ROLLBACK;

-- ---------- D2: fn_attendance_day_roster (9 arguments) ----------
BEGIN;
SELECT pg_temp.b_rpc_users();
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
-- The 7-argument positional call still resolves (trailing defaults).
SELECT pg_temp.assert_ge((public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date,
  NULL, NULL, NULL, 500, 0)->>'total')::bigint, 1, 'D2: 7-argument call still works');
-- Floor filter: every row is on that floor.
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 500, 0,
    '11111111-1111-1111-1111-11111111f001', NULL)->'rows') r
  WHERE r->>'floor_id' IS DISTINCT FROM '11111111-1111-1111-1111-11111111f001'), 0, 'D2: floor filter');
-- LIKE wildcards in the search are literal: '%' matches no name.
SELECT pg_temp.assert_eq((public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date,
  NULL, '%', NULL, 500, 0)->>'total')::bigint, 0, 'D2: search term % is literal');
-- Admin may mark every visible row; rows carry write rights.
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 500, 0)->'rows') r
  WHERE NOT (r->>'can_mark')::boolean OR r->>'write_block_id' IS NOT NULL), 0,
  'D2: admin can mark every row, written without a block');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Block A warden
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE r->>'block_id' IS DISTINCT FROM '11111111-1111-1111-1111-11111111b001'), 0,
  'D2: block warden still only gets rows of their block');
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE (r->>'can_mark')::boolean AND r->>'write_block_id' IS DISTINCT FROM '11111111-1111-1111-1111-11111111b001'), 0,
  'D2: a block warden writes marks with their block');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_hint($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 10, 0, NULL, NULL)$sql$,
  'ATTENDANCE_FORBIDDEN', 'D2: cross-tenant admin denied (9-arg)');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 10, 0, NULL, NULL)$sql$,
  '42501', 'D2: anon cannot call the 9-arg roster');
RESET ROLE;
ROLLBACK;

-- ---------- D2: roster needs students / gate-pass read rights; no Super Admin shortcut ----------
-- Student 01 (Block A) is out on an approved pass (OUT event an hour ago, not back).
BEGIN;
SELECT pg_temp.b_rpc_users();
INSERT INTO public.gate_passes (id, tenant_id, property_id, block_id, student_id, pass_number, reason, destination, out_at,
                                expected_in_at, status, requires_parent_approval, created_by)
VALUES ('11111111-1111-1111-1111-1111d2a0ad01','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001','11111111-1111-1111-1111-111111110001','GP-D2-0001','Shopping','Market',
        now() - interval '2 hours', now() + interval '4 hours', 'APPROVED', false, '00000000-0000-0000-0000-000000000011');
INSERT INTO public.gate_events (tenant_id, property_id, block_id, student_id, gate_pass_id, direction, event_at, recorded_by,
                                idempotency_key)
VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
        '11111111-1111-1111-1111-111111110001','11111111-1111-1111-1111-1111d2a0ad01','OUT', now() - interval '1 hour',
        '00000000-0000-0000-0000-000000000011','rls-d2-roster-out-1');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE r->>'student_id' = '11111111-1111-1111-1111-111111110001' AND r->>'status' = 'OUT_PASS'
    AND r->'out_pass'->>'pass_number' = 'GP-D2-0001'), 1, 'D2: admin sees the out pass on the roster');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Block A warden, default permissions
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE r->>'student_id' = '11111111-1111-1111-1111-111111110001' AND r->>'status' = 'OUT_PASS'
    AND r->'out_pass' IS NOT NULL AND jsonb_typeof(r->'out_pass') = 'object'), 1,
  'D2: a warden with gate-pass rights sees the out pass');
RESET ROLE;
-- gate_passes_view off (attendance and students rights kept): the pass is not revealed.
UPDATE public.role_assignments SET permissions = '{"gate_passes_view": false}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE r->>'status' = 'OUT_PASS' OR jsonb_typeof(r->'out_pass') = 'object'), 0,
  'D2: a warden without gate_passes_view sees no out-pass status or details');
SELECT pg_temp.assert_ge((SELECT count(*) FROM jsonb_array_elements(
  public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 1000, 0)->'rows') r
  WHERE r->>'student_id' = '11111111-1111-1111-1111-111111110001'), 1,
  'D2: ... but still sees the resident');
RESET ROLE;
-- students_view off, attendance_view kept: no resident identity at all (what the students table read gave).
UPDATE public.role_assignments SET permissions = '{"students_view": false}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq(((public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->'blocks') @>
  '[{"id": "11111111-1111-1111-1111-11111111b001", "view": true}]'::jsonb)::int, 1,
  'D2: the warden still holds attendance_view on Block A');
SELECT pg_temp.assert_eq((public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date,
  NULL, NULL, NULL, 1000, 0)->>'total')::bigint
  + jsonb_array_length(public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date,
  NULL, NULL, NULL, 1000, 0)->'rows'), 0,
  'D2: a warden without students_view gets no roster rows');
RESET ROLE;
-- Super Admin: no attendance policy, so no admin shortcut in the RPCs either.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000001'); -- SUPER_ADMIN
SELECT pg_temp.assert_eq(((public.fn_my_attendance_scope('11111111-1111-1111-1111-11111111a001')->>'is_admin')::boolean)::int,
  0, 'D2: super admin is not an attendance admin');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_attendance_day_roster('11111111-1111-1111-1111-11111111a001', current_date, NULL, NULL, NULL, 10, 0, NULL, NULL)$sql$,
  'ATTENDANCE_FORBIDDEN', 'D2: super admin gets no roster');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', current_date - 30, current_date)), 0,
  'D2: super admin gets no daily counts (the attendance table read gives them none)');
RESET ROLE;
ROLLBACK;

-- ---------- D2: fn_attendance_daily_counts ----------
BEGIN;
-- 2001-01-01: Student 01 (Block A) DAILY PRESENT + MORNING ABSENT (DAILY wins); Student 07 (Block B) ABSENT.
INSERT INTO public.attendance (tenant_id, property_id, block_id, student_id, attendance_date, session, status, marked_by) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
   '11111111-1111-1111-1111-111111110001','2001-01-01','DAILY','PRESENT','00000000-0000-0000-0000-000000000010'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
   '11111111-1111-1111-1111-111111110001','2001-01-01','MORNING','ABSENT','00000000-0000-0000-0000-000000000010'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b002',
   '11111111-1111-1111-1111-111111110007','2001-01-01','DAILY','ABSENT','00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A
SELECT pg_temp.assert_eq((SELECT attended * 10 + absent FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')), 11,
  'D2: admin counts both blocks, one status per student-day (DAILY wins)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Block A warden
SELECT pg_temp.assert_eq((SELECT attended * 10 + absent FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')), 10,
  'D2: block A warden counts only Block A marks');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Block B warden
SELECT pg_temp.assert_eq((SELECT attended * 10 + absent FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')), 1,
  'D2: block B warden counts only Block B marks');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')), 0, 'D2: cross-tenant admin gets no rows');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_attendance_daily_counts(
  '11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')), 0, 'D2: a student gets no property counts');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_hint($sql$SELECT * FROM public.fn_attendance_daily_counts('11111111-1111-1111-1111-11111111a001', '2000-01-01', '2001-06-01')$sql$,
  'ATTENDANCE_RANGE_TOO_LARGE', 'D2: range capped at 367 days');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_attendance_daily_counts('11111111-1111-1111-1111-11111111a001', '2001-01-01', '2001-01-01')$sql$,
  '42501', 'D2: anon cannot call fn_attendance_daily_counts');
RESET ROLE;
ROLLBACK;

-- ---------- D2: fn_my_conversations ----------
BEGIN;
INSERT INTO public.conversations (id, tenant_id, property_id, student_id, conversation_type, status, created_by) VALUES
  ('11111111-1111-1111-1111-1111d2c00001','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
   '11111111-1111-1111-1111-111111110001','PARENT_WARDEN','OPEN','00000000-0000-0000-0000-000000000040');
INSERT INTO public.conversation_participants (tenant_id, conversation_id, user_id, participant_role) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111d2c00001','00000000-0000-0000-0000-000000000040','PARENT'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-1111d2c00001','00000000-0000-0000-0000-000000000011','WARDEN');
INSERT INTO public.messages (tenant_id, property_id, conversation_id, sender_user_id, body, sent_at) VALUES
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111d2c00001',
   '00000000-0000-0000-0000-000000000040','first', now() - interval '3 minutes'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111d2c00001',
   '00000000-0000-0000-0000-000000000040','second', now() - interval '2 minutes'),
  ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-1111d2c00001',
   '00000000-0000-0000-0000-000000000011','reply', now() - interval '1 minute');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (participant)
SELECT pg_temp.assert_eq((SELECT unread_count FROM public.fn_my_conversations('PARENT_WARDEN', 50)
  WHERE conversation_id = '11111111-1111-1111-1111-1111d2c00001'), 2, 'D2: warden unread = the parent''s 2 messages');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_my_conversations('PARENT_WARDEN', 50)
  WHERE conversation_id = '11111111-1111-1111-1111-1111d2c00001' AND last_message_body = 'reply'), 1,
  'D2: preview = latest message');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- Parent 01 (participant)
SELECT pg_temp.assert_eq((SELECT unread_count FROM public.fn_my_conversations('PARENT_WARDEN', 50)
  WHERE conversation_id = '11111111-1111-1111-1111-1111d2c00001'), 1, 'D2: parent unread = the warden''s reply');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden B (not a participant)
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_my_conversations('PARENT_WARDEN', 50)
  WHERE conversation_id = '11111111-1111-1111-1111-1111d2c00001'), 0, 'D2: non-participant does not see it');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Tenant B admin
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_my_conversations('PARENT_WARDEN', 500)), 0,
  'D2: cross-tenant admin lists nothing');
-- Parent link revoked: RLS (can_access_conversation) hides the conversation.
RESET ROLE;
UPDATE public.student_guardians SET portal_access_enabled = false
 WHERE student_id = '11111111-1111-1111-1111-111111110001' AND guardian_id = '11111111-1111-1111-1111-11111111d001';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_my_conversations('PARENT_WARDEN', 50)
  WHERE conversation_id = '11111111-1111-1111-1111-1111d2c00001'), 0, 'D2: revoked parent link lists nothing');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT * FROM public.fn_my_conversations('PARENT_WARDEN', 50)$sql$,
  '42501', 'D2: anon cannot call fn_my_conversations');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- SECTION PRM1 — Staff permission catalog (20261209090100_staff_permission_catalog.sql)
--
-- One catalog per staff role (private.staff_permission_catalog): a Warden holds operational keys plus
-- the optional cash-collection pair invoices_view ("View dues") + payments_create ("Collect"), both
-- off by default (owner decision 2026-12-09); an Accountant only finance keys (+ reports_view).
-- Explicit boolean wins, absent = role default, a key outside the role's catalog is never honoured
-- and cannot be stored. A non-empty bag is stored complete; a bag equal to the role defaults is
-- stored as '{}'. For a Warden, payments_create = true needs invoices_view = true (22023, hint
-- STAFF_PERMISSION_REQUIRES_KEY).
--
-- Uses the helpers defined at the top of supabase/tests/rls_tests.sql (pg_temp.assume,
-- pg_temp.assume_anon, pg_temp.assume_service, pg_temp.assert_eq, pg_temp.assert_sqlstate,
-- pg_temp.affected, pg_temp.assert_throws, pg_temp.assert_ge, and pg_temp.assert_hint /
-- pg_temp.b_rpc_users from its mobile v2 sections). Fixtures from its header: tenant A 1111…1111,
-- property A1 …a001, block A …b001, block B …b002, admin_A ..010, warden_A_blockA ..011,
-- warden_A_blockB ..012, accountant_A ..013 (tenant-wide, property NULL), admin_B ..100 (tenant B),
-- student_01 ..020 (Student 01 …0001, guardian …d001), invoice …0e02 (Student 02, A1, part-paid).
--
-- NOTE for the suite owner — blocks of supabase/tests/rls_tests.sql that PRM1 broke on purpose (they
-- granted one role another role's keys, so the UPDATE fails with 22023 and aborts the transaction).
-- They have been deleted; the numbered PRM1 replacements are at the end of this section (14-20).
-- 17 (4b), 18 (B12 tail) and 19 (P7/B12) restore the Warden cash-collection tests in updated form
-- (the Warden is given the invoices_view + payments_create pair); PRM-CASH 21-25 add the dependency
-- rule, the property scope, the raw-write hardening (20261209090100 §5) and the receipt read (§6:
-- payments_view, or a Warden's own collections only).
-- The "8 activate_allocation" assertions of section 6 now expect 42501 for every client role.
-- Deleted blocks:
--   * SECTION 13 "Per-staff custom permission override" (~lines 590-638: Warden "invoices",
--     Accountant "invoices": false; the legacy keys were already rejected by
--     role_assignments_permissions_shape)                                         -> replacement 14
--   * SECTION 14 "Per-staff custom permission override, operational side" (~lines 640-685:
--     Accountant "attendance", Warden "attendance": false)                          -> replacement 15
--   * SECTION 15 "Fully granular per-verb permissions" (~lines 687-755: Warden invoices_view,
--     Accountant students_create)                                                    -> replacement 16
--   * "4b) A Warden who may create invoices + payments but NOT view allocations" (~lines 1348-1364:
--     Warden invoices_create / invoices_view / payments_create)                     -> replacement 17
--   * SECTION "Mobile v2 cash payments (B12)": only the tail from "-- Granting payments_create lets
--     the warden record." up to, not including, the block's ROLLBACK (~lines 2964-2983; Warden
--     payments_create, then "permissions - 'payments_create'"); keep the rest      -> replacement 18
--   * "B12: payments_create scoped to another property; revoked accountant" (~lines 4136-4167:
--     Warden ..0b11 payments_create)                                                 -> replacement 19
--   * B25 "accountant with an explicit student key" and "accountant with an operational (gate) key"
--     (~lines 4896-4924: Accountant students_edit / gate_passes_view)               -> replacement 20
-- Blocks that set a single in-catalog Warden key (allocations_edit, gate_passes_edit / gate_events /
-- students_view: false) keep working: absent keys are the Warden defaults, which those tests rely on.
-- =============================================================================

-- 1) The catalog: 43 Warden keys, 14 Accountant keys, the documented defaults, no other roles.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'WARDEN'), 43, 'PRM1/WFP1: Warden catalog has 43 keys');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'ACCOUNTANT'), 14, 'PRM1: Accountant catalog has 14 keys');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role NOT IN ('WARDEN','ACCOUNTANT')), 0, 'PRM1: catalog holds staff roles only');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'WARDEN' AND c.default_allowed), 19, 'PRM1: 19 Warden defaults on (the 20261026100000 empty-bag list)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'ACCOUNTANT' AND c.default_allowed), 9, 'PRM1: 9 Accountant defaults on');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'ACCOUNTANT' AND c.key LIKE 'students%'), 0, 'PRM1: no student keys for an Accountant');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'WARDEN' AND (c.key LIKE 'invoices%' OR c.key LIKE 'payments%' OR c.key LIKE 'fee_plans%' OR c.key = 'refunds')), 13, 'WFP1: a Warden has exactly thirteen finance keys (fee templates, invoices and payments view/add/edit/delete, refunds)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'WARDEN' AND (c.key LIKE 'invoices%' OR c.key LIKE 'payments%' OR c.key LIKE 'fee_plans%' OR c.key = 'refunds')
    AND c.key IN ('invoices_view', 'payments_create')), 2, 'PRM1: ... the cash-collection pair invoices_view + payments_create');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = 'WARDEN' AND (c.key LIKE 'invoices%' OR c.key LIKE 'payments%' OR c.key LIKE 'fee_plans%' OR c.key = 'refunds')
    AND c.default_allowed), 0, 'PRM1: ... both off by default (cash collection is an optional toggle)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM (SELECT c.key FROM private.staff_permission_catalog() c GROUP BY c.role, c.key HAVING count(*) > 1) d), 0, 'PRM1: no duplicate (role, key)');
ROLLBACK;

-- 2) Catalog functions are not open to PUBLIC / anon; authenticated may execute (the trigger runs as the writer).
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname IN ('staff_permission_catalog','staff_permission_default','staff_permission_allowed')
    AND (has_function_privilege('public', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))), 0,
  'PRM1: catalog functions not executable by PUBLIC / anon');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname IN ('staff_permission_catalog','staff_permission_default','staff_permission_allowed')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 3,
  'PRM1: catalog functions executable by authenticated');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname IN ('has_finance_permission','has_role_permission','has_operational_permission_property','has_operational_permission_scope')
    AND p.prosecdef AND p.proconfig IS NOT NULL), 4,
  'PRM1: rewritten helpers stay SECURITY DEFINER with a pinned search_path');
ROLLBACK;

-- 3) Existing data is clean: no WARDEN / ACCOUNTANT row holds a key outside its catalog, and every
--    non-empty staff bag is complete.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra, jsonb_object_keys(ra.permissions) k
  WHERE ra.role IN ('WARDEN','ACCOUNTANT') AND private.staff_permission_default(ra.role, k) IS NULL), 0,
  'PRM1: no staff row holds a foreign permission key');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra
  WHERE ra.role IN ('WARDEN','ACCOUNTANT') AND ra.permissions <> '{}'::jsonb
    AND (SELECT count(*) FROM jsonb_object_keys(ra.permissions)) <>
        (SELECT count(*) FROM private.staff_permission_catalog() c WHERE c.role = ra.role)), 0,
  'PRM1: every customised staff bag is complete');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra
  WHERE ra.role = 'WARDEN' AND ra.permissions -> 'payments_create' = 'true'::jsonb
    AND ra.permissions -> 'invoices_view' IS DISTINCT FROM 'true'::jsonb), 0,
  'PRM1: no Warden may collect without "View dues"');
ROLLBACK;

-- 4) Accountant with role defaults: finance yes, operational / student writes / admin-only finance no.
BEGIN;
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1: Accountant (defaults) can view invoices');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_payments('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1: Accountant (defaults) can record payments');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_manage_refunds('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1: Accountant (defaults) can manage refunds');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_delete_payments('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Accountant (defaults) cannot delete payments');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_students('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Accountant cannot create students');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_edit_students('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Accountant cannot edit students');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_attendance('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001') THEN 1 ELSE 0 END), 0, 'PRM1: Accountant cannot view attendance');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'PRM1: Accountant (defaults) reads Tenant A invoices through RLS');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'PRM1: Accountant reads no attendance through RLS');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'PRM1: Accountant A cannot read Tenant B invoices');
ROLLBACK;

-- 5) An Accountant can never be granted student edits or Warden features — not by the Hostel Admin,
--    not by the service role, not on insert.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"students_edit": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'$sql$,
  '22023', 'PRM1: admin cannot grant an Accountant students_edit');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"attendance_view": true, "invoices_view": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'$sql$,
  '22023', 'PRM1: one foreign key rejects the whole Accountant bag');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  '22023', 'PRM1: admin cannot grant a Warden invoices_create');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_view": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  '22023', 'PRM1: admin cannot grant a Warden payments_view (payment history / deposit ledger)');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"refunds": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  '22023', 'PRM1: admin cannot grant a Warden refunds');
RESET ROLE;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"students_delete": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'$sql$,
  '22023', 'PRM1: service role cannot store students_delete on an Accountant either');
SELECT pg_temp.assert_sqlstate(
  $sql$INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, is_active, permissions)
       VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000012','ACCOUNTANT','11111111-1111-1111-1111-11111111a001', false, '{"gate_passes_view": true}'::jsonb)$sql$,
  '22023', 'PRM1: insert with a foreign key is rejected');
RESET ROLE;
-- The Accountant still has role defaults (nothing was written).
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT' AND permissions = '{}'::jsonb), 1,
  'PRM1: rejected writes left the Accountant on role defaults');
ROLLBACK;

-- 6) Staff keys are rejected on any other role; HOSTEL_ADMIN keeps its own key.
BEGIN;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices_view": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000010' AND role='HOSTEL_ADMIN'$sql$,
  '22023', 'PRM1: staff key rejected on a HOSTEL_ADMIN row');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"students_view": true}'::jsonb
        WHERE user_id='00000000-0000-0000-0000-000000000020' AND role='STUDENT'$sql$,
  '22023', 'PRM1: staff key rejected on a STUDENT row');
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"complaint_reopen_override": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000010' AND role='HOSTEL_ADMIN'$sql$),
  1, 'PRM1: HOSTEL_ADMIN keeps complaint_reopen_override (not a staff key)');
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"student_finance_view": false}'::jsonb
        WHERE user_id='00000000-0000-0000-0000-000000000020' AND role='STUDENT'$sql$),
  1, 'PRM1: STUDENT keeps student_* module keys');
ROLLBACK;

-- 7) Normalisation: a partial bag is stored complete; a bag equal to the defaults is stored as {}.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
UPDATE public.role_assignments SET permissions = '{"payments_edit": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra, jsonb_object_keys(ra.permissions) k
  WHERE ra.tenant_id='11111111-1111-1111-1111-111111111111' AND ra.user_id='00000000-0000-0000-0000-000000000013' AND ra.role='ACCOUNTANT'), 14,
  'PRM1: partial Accountant bag stored with all 14 keys');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'
    AND permissions @> '{"payments_edit": true, "invoices_view": true, "payments_delete": false, "reports_view": false}'::jsonb), 1,
  'PRM1: missing keys filled with the Accountant defaults');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_edit_payments('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1: explicit payments_edit=true honoured for an Accountant');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "refunds": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT' AND permissions = '{}'::jsonb), 1,
  'PRM1: a bag equal to the role defaults is stored as {}');
ROLLBACK;

-- 8) Explicit false is honoured (Accountant invoices off), through RLS too.
BEGIN;
UPDATE public.role_assignments SET permissions = '{"invoices_view": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'PRM1: Accountant with invoices_view=false reads no invoices');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.payments WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'PRM1: ... but still reads payments (default on)');
ROLLBACK;

-- 9) Warden: defaults on the empty bag, block scope, and a customised bag no longer turns every
--    absent key on.
BEGIN;
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.has_operational_permission_scope('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001','attendance_create') THEN 1 ELSE 0 END), 1, 'PRM1: Warden (defaults) marks attendance in own block');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.has_operational_permission_scope('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b002','attendance_create') THEN 1 ELSE 0 END), 0, 'PRM1: Warden block A cannot mark attendance in block B (wrong block)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.has_operational_permission_property('00000000-0000-0000-0000-000000000011','22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001','students_view') THEN 1 ELSE 0 END), 0, 'PRM1: Warden A has nothing in Tenant B (cross-tenant)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_manage_notices('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Warden (defaults) cannot publish notices');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Warden (defaults) has no invoice access');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_payments('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Warden (defaults) cannot collect payments');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_delete_students('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: Warden (defaults) cannot delete students');
-- Admin turns Notices on only.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
UPDATE public.role_assignments SET permissions = '{"notices": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra, jsonb_object_keys(ra.permissions) k
  WHERE ra.tenant_id='11111111-1111-1111-1111-111111111111' AND ra.user_id='00000000-0000-0000-0000-000000000011' AND ra.role='WARDEN'), 43,
  'PRM1: partial Warden bag stored with all 43 keys');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'
    AND permissions @> '{"invoices_view": false, "payments_create": false}'::jsonb), 1,
  'PRM1: ... with cash collection written out as off (role default)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_manage_notices('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1: Warden with notices=true can publish notices');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_manage_mess_menus('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: ... and mess menu stays off (no more "any key set = everything on")');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_verify_refunds('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: ... and refund clearance stays off');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_attendance('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001') THEN 1 ELSE 0 END), 1, 'PRM1: ... and default attendance stays on');
ROLLBACK;

-- 10) Relationship / revoked access: a revoked Accountant gets nothing; an admin of another tenant
--     cannot change Tenant A staff permissions.
BEGIN;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1: revoked Accountant has no finance access');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"refunds": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013'$sql$),
  0, 'PRM1: admin_B cannot change Tenant A staff permissions');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- the Accountant themself (no self-update policy since S4)
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"refunds": false}'::jsonb
        WHERE user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'$sql$),
  0, 'PRM1: an Accountant cannot change their own permissions (self-access denied)');
ROLLBACK;

-- 11) Wrong shape still fails on the existing constraint (the trigger leaves non-booleans in place).
BEGIN;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"refunds": "yes"}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'$sql$,
  '23514', 'PRM1: non-boolean permission value rejected by role_assignments_permissions_shape');
ROLLBACK;

-- 12) The caller-only public wrappers still refuse to answer about another user.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A asks about the Accountant
SELECT pg_temp.assert_eq((SELECT CASE WHEN public.has_finance_permission('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','invoices_view') THEN 1 ELSE 0 END), 0, 'PRM1: wrapper answers only about the caller');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- the Accountant asks about themself
SELECT pg_temp.assert_eq((SELECT CASE WHEN public.has_finance_permission('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','invoices_view') THEN 1 ELSE 0 END), 1, 'PRM1: wrapper answers about the caller');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT private.staff_permission_catalog()$sql$,
  '42501', 'PRM1: anon cannot execute the catalog');
ROLLBACK;

-- 13) Capability flag.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'PRM1'), 1, 'PRM1: capability registered');
ROLLBACK;

-- =============================================================================
-- PRM1 replacements for the rls_tests.sql blocks listed in the header (14-20) and the B25 helper
-- (fn_accountant_has_explicit_key honours ACCOUNTANT catalog keys only).
-- =============================================================================

-- 14) Replaces SECTION 13 (per-staff finance override). A Warden cannot be given invoice writes or
--     payment history (only the optional cash-collection pair, see 21-25); an Accountant's
--     invoices_view can be switched off; the Accountant defaults read invoices.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, defaults
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/13: WardenA (defaults) cannot read Tenant A invoices');
RESET ROLE;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011'$sql$,
  '22023', 'PRM1/13: invoices_create cannot be stored on a Warden');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_view": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011'$sql$,
  '22023', 'PRM1/13: payments_view cannot be stored on a Warden');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011'$sql$,
  '22023', 'PRM1/13: the legacy "invoices" key cannot be stored on a Warden either');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.refunds WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/13: WardenA reads no Tenant A refunds');
RESET ROLE;
ROLLBACK;

BEGIN;
UPDATE public.role_assignments SET permissions = '{"invoices_view": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, invoices_view off
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/13: AccountantA with invoices_view=false cannot read Tenant A invoices');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'PRM1/13: AccountantA (defaults) reads Tenant A invoices');
RESET ROLE;
ROLLBACK;

-- 15) Replaces SECTION 14 (per-staff operational override). An Accountant cannot be given
--     attendance; a Warden's attendance_view can be switched off; the Warden defaults read it.
BEGIN;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"attendance_view": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013'$sql$,
  '22023', 'PRM1/14: attendance_view cannot be stored on an Accountant');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/14: AccountantA reads no Tenant A attendance');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.gate_passes WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/14: AccountantA reads no Tenant A gate passes');
RESET ROLE;
ROLLBACK;

BEGIN;
UPDATE public.role_assignments SET permissions = '{"attendance_view": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, attendance_view off
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'PRM1/14: WardenA with attendance_view=false cannot read Tenant A attendance');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, defaults
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'PRM1/14: WardenA (defaults) reads Tenant A attendance');
RESET ROLE;
ROLLBACK;

-- 16) Replaces SECTION 15 (per-verb keys). The invoice verbs stay independent inside the Accountant
--     catalog; neither role can take the other's verbs; the Warden student defaults are unchanged.
BEGIN;
UPDATE public.role_assignments SET permissions = '{"invoices_edit": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013';
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1/15: AccountantA with invoices_edit=false still views invoices');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_edit_invoices('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM1/15: ... but cannot edit them');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_invoices('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM1/15: ... and can still raise them (verbs independent)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'PRM1/15: AccountantA with invoices_edit=false reads Tenant A invoices');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults
UPDATE public.invoices SET notes='reviewed' WHERE id='11111111-1111-1111-1111-111111110e04';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e04' AND notes='reviewed'),
  1, 'PRM1/15: AccountantA (defaults) edits Tenant A invoices');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"students_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013'$sql$,
  '22023', 'PRM1/15: students_create cannot be stored on an Accountant');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, status)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','ADM-PRM1-01','Test Student','APPLICANT')$sql$,
  'PRM1/15: AccountantA cannot create a student');
RESET ROLE;
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, defaults
INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, status)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','ADM-PRM1-03','Test Student 3','APPLICANT');
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.students WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND admission_number='ADM-PRM1-03'),
  1, 'PRM1/15: WardenA (defaults) creates students');
SELECT pg_temp.assert_throws(
  $sql$DELETE FROM public.students WHERE admission_number='ADM-PRM1-03'$sql$,
  'PRM1/15: WardenA (defaults) cannot delete a student');
RESET ROLE;
ROLLBACK;

-- 17) Restores "4b" (fn_add_student_charge by staff other than the admin) in updated form. The old
--     Warden bag (invoices_create + the cash-collection pair) is still refused: invoices_create is not
--     a Warden key. A Warden WITH Cash collection still cannot add a charge (it needs
--     can_create_invoices before the paid-now branch), unpaid or paid now, and nothing is written.
--     Only the Accountant adds the charge; it is tied to the open allocation and a paid one does not
--     activate the stay.
BEGIN;
UPDATE public.allocations SET status='PENDING_PAYMENT' WHERE id='11111111-1111-1111-1111-1111111100a2';
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = '{"not_a_key": true, "invoices_view": true, "payments_create": true, "allocations_view": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011'$sql$,
  'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG', 'PRM1/4b: a bag with an unknown key is refused');
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true, "allocations_view": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'
    AND permissions @> '{"invoices_view": true, "payments_create": true, "allocations_view": false}'::jsonb), 1,
  'PRM1/4b: the Warden cash-collection bag is accepted');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, cash collection on
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 100000, current_date, 'Warden unpaid')$sql$,
  '42501', 'PRM1/4b: a Warden with cash collection cannot add an unpaid charge');
SELECT pg_temp.assert_sqlstate(
  $sql$SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 50000, current_date, 'Warden paid', 50000, 'CASH', NULL, NULL)$sql$,
  '42501', 'PRM1/4b: ... nor a paid-now charge');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 100000, current_date, 'Accountant unpaid');
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 50000, current_date, 'Accountant paid', 50000, 'CASH', NULL, NULL);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes IN ('Opening dues: Warden unpaid', 'Opening dues: Warden paid')), 0, 'PRM1/4b: the refused Warden calls wrote no invoice');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE recorded_by='00000000-0000-0000-0000-000000000011'), 0, 'PRM1/4b: ... and no payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Accountant unpaid' AND allocation_id='11111111-1111-1111-1111-1111111100a2'), 1, 'PRM1/4b: accountant charge tied to the open allocation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Accountant paid' AND allocation_id='11111111-1111-1111-1111-1111111100a2' AND status='PAID'), 1, 'PRM1/4b: accountant paid charge recorded');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='PENDING_PAYMENT'), 1, 'PRM1/4b: a paid one-off charge does not activate the stay');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 0, 'PRM1/4b: a paid one-off charge credits no deposit');
ROLLBACK;

-- 18) Restores the tail of the B12 cash-payment block ("Granting payments_create lets the warden
--     record"). The Hostel Admin turns Cash collection on for Warden_A_blockA (invoices_view +
--     payments_create); the Warden records with an idempotency key, a retry replays, and once
--     payments_create is withdrawn the replay is re-authorized and refused (no stored payment
--     returned).
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, defaults (toggle off)
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1206',
  '11111111-1111-1111-1111-111111110e02', 'UPI', 500, 'UPI-REF', NULL, NULL)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM1/B12: a Warden with role defaults may not record a payment');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A turns Cash collection on
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
DO $$
DECLARE r1 jsonb; r2 jsonb;
BEGIN
  r1 := public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1206', '11111111-1111-1111-1111-111111110e02',
          'UPI', 500, 'UPI-REF', NULL, NULL);
  PERFORM pg_temp.assert_eq((r1->>'replayed' = 'false')::int, 1, 'PRM1/B12: the Warden with Cash collection records');
  r2 := public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1206', '11111111-1111-1111-1111-111111110e02',
          'UPI', 500, 'UPI-REF', NULL, NULL);
  PERFORM pg_temp.assert_eq((r2->>'replayed' = 'true')::int, 1, 'PRM1/B12: the Warden''s retry replays');
  PERFORM pg_temp.assert_eq((r2->>'payment_id' = r1->>'payment_id')::int, 1, 'PRM1/B12: ... and returns the first payment');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b1206' AND recorded_by = '00000000-0000-0000-0000-000000000011'
    AND status = 'CAPTURED' AND amount_paise = 500 AND invoice_id = '11111111-1111-1111-1111-111111110e02'), 1,
  'PRM1/B12: exactly one CAPTURED payment recorded by the Warden');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs
  WHERE action = 'MANUAL_PAYMENT_RECORDED' AND after_data->>'client_request_id' = '11111111-1111-1111-1111-1111111b1206'
    AND after_data->>'channel' = 'mobile' AND actor_user_id = '00000000-0000-0000-0000-000000000011'), 1,
  'PRM1/B12: one audit row with the Warden as actor, none for the replay');
-- Withdraw "Collect" (key absent = role default false); "View dues" stays, so the bag is valid.
UPDATE public.role_assignments SET permissions = permissions - 'payments_create'
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'WARDEN';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE user_id = '00000000-0000-0000-0000-000000000011' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'WARDEN'
    AND permissions @> '{"payments_create": false, "invoices_view": true}'::jsonb), 1,
  'PRM1/B12: the withdrawn key is stored as the role default (off)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1206',
  '11111111-1111-1111-1111-111111110e02', 'UPI', 500, 'UPI-REF', NULL, NULL)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM1/B12: a Warden replay is re-authorized (Cash collection withdrawn -> forbidden, no stored payment returned)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b1206'), 1, 'PRM1/B12: still exactly one payment for the Warden key');
ROLLBACK;

-- 18b) The same replay re-authorization on the Accountant: record, withdraw payments_create, replay
--      -> forbidden.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults
SELECT pg_temp.assert_eq(
  (SELECT (public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1207', '11111111-1111-1111-1111-111111110e02',
     'UPI', 500, 'UPI-REF', NULL, NULL)->>'replayed' = 'false')::int),
  1, 'PRM1/B12: the Accountant (defaults) records');
RESET ROLE;
UPDATE public.role_assignments SET permissions = '{"payments_create": false}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b1207',
  '11111111-1111-1111-1111-111111110e02', 'UPI', 500, 'UPI-REF', NULL, NULL)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM1/B12: an Accountant replay is re-authorized (payments_create withdrawn -> forbidden)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b1207'), 1, 'PRM1/B12: the Accountant call recorded exactly one payment');
ROLLBACK;

-- 19) Restores "P7/B12: payments_create scoped to another property; revoked ..." for a Warden. The
--     property-wide Warden ..0b11 (A1, no block) with Cash collection records on an A1 invoice, is
--     refused on an A2 invoice, and once revoked gets "not found" (no active role in the tenant).
BEGIN;
SELECT pg_temp.b_rpc_users();
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000b11' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b11'); -- Warden of A1, Cash collection on
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7211',
  '11111111-1111-1111-1111-111111110e05', 'CASH', 1000)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM1/P7/B12: an A1 Warden with Cash collection cannot record on an A2 invoice');
SELECT pg_temp.assert_eq(
  (SELECT (public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7212', '11111111-1111-1111-1111-111111110e02',
     'CASH', 1000)->>'replayed' = 'false')::int),
  1, 'PRM1/P7/B12: the A1 Warden with Cash collection records on an A1 invoice');
RESET ROLE;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000b11' AND tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000b11'); -- the same Warden, revoked (toggle still stored)
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7213',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'INVOICE_NOT_FOUND', 'PRM1/P7/B12: a revoked Warden gets not found (no active role in the tenant)');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7212',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'INVOICE_NOT_FOUND', 'PRM1/P7/B12: ... and cannot replay their earlier key either');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id IN ('11111111-1111-1111-1111-1111111b7211','11111111-1111-1111-1111-1111111b7213')), 0,
  'PRM1/P7/B12: refused Warden calls recorded nothing');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b7212'
    AND recorded_by = '00000000-0000-0000-0000-000000000b11'), 1, 'PRM1/P7/B12: the in-scope Warden call recorded one payment');
ROLLBACK;

-- 19b) The same property-scope rule on an Accountant scoped to A1, and a revoked Accountant.
BEGIN;
UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001'
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND tenant_id = '11111111-1111-1111-1111-111111111111' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant scoped to A1
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7201',
  '11111111-1111-1111-1111-111111110e05', 'CASH', 1000)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM1/P7/B12: an A1-scoped Accountant cannot record on an A2 invoice');
SELECT pg_temp.assert_eq(
  (SELECT (public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7202', '11111111-1111-1111-1111-111111110e02',
     'CASH', 1000)->>'replayed' = 'false')::int),
  1, 'PRM1/P7/B12: the A1-scoped Accountant records on an A1 invoice');
RESET ROLE;
UPDATE public.role_assignments SET is_active = false, revoked_at = now()
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND tenant_id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A, revoked
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7203',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'INVOICE_NOT_FOUND', 'PRM1/P7/B12: a revoked accountant gets not found (no active role in the tenant)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id IN ('11111111-1111-1111-1111-1111111b7201','11111111-1111-1111-1111-1111111b7203')), 0,
  'PRM1/P7/B12: refused Accountant calls recorded nothing');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b7202'
    AND recorded_by = '00000000-0000-0000-0000-000000000013'), 1, 'PRM1/P7/B12: the in-scope Accountant call recorded one payment');
ROLLBACK;

-- 20) Replaces the two B25 "accountant with an explicit student / gate key" blocks. Such keys cannot
--     be stored; and even if one reaches a stored bag past the trigger (simulated by disabling it),
--     fn_accountant_has_explicit_key ignores it, so no full student rows, guardians or links.
BEGIN;
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001',
              permissions = '{"students_edit": true}'::jsonb
        WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT'$sql$,
  '22023', 'PRM1/B25: students_edit cannot be stored on an Accountant');
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"gate_passes_view": true}'::jsonb
        WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT'$sql$,
  '22023', 'PRM1/B25: gate_passes_view cannot be stored on an Accountant');
ROLLBACK;

BEGIN;
ALTER TABLE public.role_assignments DISABLE TRIGGER trg_role_assignments_staff_permissions;
UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001',
       permissions = '{"students_edit": true, "gate_passes_view": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT CASE WHEN public.fn_accountant_has_explicit_key('11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-11111111a001', ARRAY['students_edit', 'gate_passes_view']) THEN 1 ELSE 0 END), 0,
  'PRM1/B25: a foreign key that bypassed the trigger is not honoured');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students
  WHERE property_id = '11111111-1111-1111-1111-11111111a001'), 0, 'PRM1/B25: ... so no full student rows');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.guardians WHERE id = '11111111-1111-1111-1111-11111111d001'), 0,
  'PRM1/B25: ... no guardians');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.student_guardians
  WHERE student_id = '11111111-1111-1111-1111-111111110001'), 0, 'PRM1/B25: ... and no link rows');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_gate_passes('00000000-0000-0000-0000-000000000013','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0,
  'PRM1/B25: ... and no gate access through the permission helpers');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.fn_student_finance_directory('11111111-1111-1111-1111-11111111a001')), 1,
  'PRM1/B25: the Accountant keeps the read-only finance directory');
RESET ROLE;
ROLLBACK;

BEGIN;
-- Positive control: an in-catalog explicit true is still seen by the helper.
UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001',
       permissions = '{"payments_edit": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000013' AND role = 'ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_eq((SELECT CASE WHEN public.fn_accountant_has_explicit_key('11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-11111111a001', ARRAY['payments_edit']) THEN 1 ELSE 0 END), 1,
  'PRM1/B25: an ACCOUNTANT catalog key with an explicit true is seen');
SELECT pg_temp.assert_eq((SELECT CASE WHEN public.fn_accountant_has_explicit_key('11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-11111111a002', ARRAY['payments_edit']) THEN 1 ELSE 0 END), 0,
  'PRM1/B25: ... only on the property the assignment covers');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- PRM-CASH — Warden cash collection, an optional toggle (owner decision 2026-12-09, PRM1 amendment).
-- Keys: invoices_view ("View dues") + payments_create ("Collect"), both off by default; Collect needs
-- View dues. Scope is the PROPERTY (has_finance_permission ignores block_id). Nothing else in finance
-- reaches a Warden, and the raw-write paths behind can_create_payments are closed (20261209090100 §5).
-- Fixtures as above, plus Student 07 (…0007, block B …b002, allocation …00a7) and Tenant B invoice
-- 2222…0e01.
-- =============================================================================

-- 21) Dependency rule: Collect without View dues is refused (explicitly or by the absent default),
--     for the admin and the service role alike; View dues alone is a valid, read-only bag; switching
--     View dues off while Collect is on is refused; the pair at defaults is stored as {}.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_sqlstate(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  '22023', 'PRM-CASH: Collect without View dues (absent = off) is rejected with 22023');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: ... with hint STAFF_PERMISSION_REQUIRES_KEY');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_create": true, "invoices_view": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: Collect with View dues explicitly off is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_create": true, "not_a_key": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG', 'PRM-CASH: a foreign key is reported before the dependency');
RESET ROLE;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = '{"payments_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: the service role cannot store Collect without View dues either');
SELECT pg_temp.assert_hint(
  $sql$INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, is_active, permissions)
       VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000013','WARDEN','11111111-1111-1111-1111-11111111a002', false, '{"payments_create": true}'::jsonb)$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: insert with Collect but no View dues is rejected');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN' AND permissions = '{}'::jsonb), 1,
  'PRM-CASH: rejected writes left the Warden on role defaults');
-- View dues alone: valid, stored complete, read-only.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
UPDATE public.role_assignments SET permissions = '{"invoices_view": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra, jsonb_object_keys(ra.permissions) k
  WHERE ra.tenant_id='11111111-1111-1111-1111-111111111111' AND ra.user_id='00000000-0000-0000-0000-000000000011' AND ra.role='WARDEN'), 43,
  'PRM-CASH: View dues alone is stored complete (43 keys)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM-CASH: View dues alone -> can view invoices');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_payments('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 0, 'PRM-CASH: ... but cannot collect');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 1, 'PRM-CASH: View dues alone reads Tenant A invoices through RLS');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7101',
  '11111111-1111-1111-1111-111111110e02', 'CASH', 1000)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM-CASH: View dues alone cannot record a payment');
RESET ROLE;
-- Pair on, then View dues off while Collect stays on: refused (turn Collect off first).
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"invoices_view": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: View dues cannot be switched off while Collect is on');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions - 'invoices_view'
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'PRM-CASH: ... nor removed (absent = off)');
-- Both off again = role defaults -> stored as {}.
UPDATE public.role_assignments SET permissions = '{"invoices_view": false, "payments_create": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN' AND permissions = '{}'::jsonb), 1,
  'PRM-CASH: the pair at its defaults is stored as {}');
-- The Accountant is not bound by the Warden rule (payments_create without invoices_view stays valid there).
UPDATE public.role_assignments SET permissions = '{"invoices_view": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT'
    AND permissions @> '{"invoices_view": false, "payments_create": true}'::jsonb), 1,
  'PRM-CASH: the dependency applies to a Warden only');
ROLLBACK;

-- 22) Toggle on (the pair): collection and a property-scoped dues read, nothing else in finance.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments ra, jsonb_object_keys(ra.permissions) k
  WHERE ra.tenant_id='11111111-1111-1111-1111-111111111111' AND ra.user_id='00000000-0000-0000-0000-000000000011' AND ra.role='WARDEN'), 43,
  'PRM-CASH: the pair is stored complete (43 keys)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_payments('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM-CASH: toggled Warden can collect at A1');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_view_invoices('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001') THEN 1 ELSE 0 END), 1, 'PRM-CASH: toggled Warden can view dues at A1');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.can_create_payments('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002') THEN 1 ELSE 0 END), 0, 'PRM-CASH: ... but not at A2 (wrong property)');
SELECT pg_temp.assert_eq((
  SELECT (CASE WHEN private.can_view_payments(u, t, p)    THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_edit_payments(u, t, p)    THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_delete_payments(u, t, p)  THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_create_invoices(u, t, p)  THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_edit_invoices(u, t, p)    THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_delete_invoices(u, t, p)  THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_view_fee_plans(u, t, p)   THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_create_fee_plans(u, t, p) THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_edit_fee_plans(u, t, p)   THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_delete_fee_plans(u, t, p) THEN 1 ELSE 0 END)
       + (CASE WHEN private.can_manage_refunds(u, t, p)   THEN 1 ELSE 0 END)
    FROM (SELECT '00000000-0000-0000-0000-000000000011'::uuid AS u, '11111111-1111-1111-1111-111111111111'::uuid AS t,
                 '11111111-1111-1111-1111-11111111a001'::uuid AS p) x), 0,
  'PRM-CASH: no other finance capability (payment history / edits, invoice writes, fee plans, refunds)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.invoices WHERE property_id='11111111-1111-1111-1111-11111111a001'), 1, 'PRM-CASH: toggled Warden reads A1 invoices');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE property_id='11111111-1111-1111-1111-11111111a002'), 0, 'PRM-CASH: ... no A2 invoices (wrong property)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE tenant_id='22222222-2222-2222-2222-222222222222'), 0, 'PRM-CASH: ... no Tenant B invoices (cross-tenant)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'PRM-CASH: toggled Warden reads no payments (no payments_view)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'PRM-CASH: ... no deposit ledger');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.refunds WHERE tenant_id='11111111-1111-1111-1111-111111111111'), 0, 'PRM-CASH: ... no refunds');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.invoices SET notes = 'warden edit'
  WHERE id = '11111111-1111-1111-1111-111111110e02'$sql$), 0, 'PRM-CASH: toggled Warden cannot UPDATE an invoice');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM public.invoices
  WHERE id = '11111111-1111-1111-1111-111111110e04'$sql$), 0, 'PRM-CASH: toggled Warden cannot DELETE an invoice');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.invoices (tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002','11111111-1111-1111-1111-1111111100a2','INV-PRM-CASH-W', current_date, current_date + 7, 'ISSUED', 1000, 1000, 0, 1000)$sql$,
  'PRM-CASH: toggled Warden cannot INSERT an invoice');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.payments SET offline_reference = 'warden edit'
  WHERE id = '11111111-1111-1111-1111-11111111af02'$sql$), 0, 'PRM-CASH: toggled Warden cannot UPDATE a payment');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM public.payments
  WHERE id = '11111111-1111-1111-1111-11111111af02'$sql$), 0, 'PRM-CASH: toggled Warden cannot DELETE a payment');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes = 'warden edit' OR invoice_number = 'INV-PRM-CASH-W'), 0, 'PRM-CASH: no invoice was written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE id = '11111111-1111-1111-1111-11111111af02' AND offline_reference IS DISTINCT FROM 'warden edit'), 1, 'PRM-CASH: the payment is untouched');
-- WFP1: all eleven new Warden Finance keys are in the catalog (default off) and each write key needs
-- its View key; refund APPROVAL is not a key; an unknown key is still refused.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM unnest(ARRAY['fee_plans_view','fee_plans_create','fee_plans_edit','fee_plans_delete','invoices_create',
                                    'invoices_edit','invoices_delete','payments_view','payments_edit','payments_delete','refunds']) AS k(key)
   WHERE private.staff_permission_default('WARDEN', k.key) IS FALSE), 11,
  'WFP1: the 11 new Warden finance keys are in the catalog and default off');
SELECT pg_temp.assert_eq((SELECT count(*) FROM private.staff_permission_catalog() WHERE role = 'WARDEN'), 43,
  'WFP1: the Warden catalog has 43 keys');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"not_a_key": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG', 'WFP1: an unknown key is refused on a toggled Warden');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"not_a_key": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG', 'PRM-CASH: even an explicit false for an unknown key is refused');
-- Dependencies: a write key without its View key is rejected (the toggled bag has payments_view /
-- fee_plans_view off, and invoices_view is switched off here).
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"invoices_view": false, "payments_create": false, "invoices_create": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: invoices_create without invoices_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"invoices_view": false, "payments_create": false, "invoices_delete": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: invoices_delete without invoices_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"payments_edit": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: payments_edit without payments_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"payments_delete": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: payments_delete without payments_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"fee_plans_delete": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: fee_plans_delete without fee_plans_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"refunds": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: refunds (a refund request) without payments_view is rejected');
SELECT pg_temp.assert_hint(
  $sql$UPDATE public.role_assignments SET permissions = permissions || '{"fee_plans_edit": true}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'$sql$,
  'STAFF_PERMISSION_REQUIRES_KEY', 'WFP1: fee_plans_edit without fee_plans_view is rejected');
-- With its View keys on, the new write keys store.
UPDATE public.role_assignments SET permissions = permissions || '{"payments_view": true, "refunds": true, "fee_plans_view": true, "fee_plans_edit": true, "fee_plans_delete": true, "invoices_create": true, "invoices_delete": true, "payments_edit": true, "payments_delete": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'
    AND permissions @> '{"payments_view": true, "refunds": true, "fee_plans_view": true, "fee_plans_edit": true, "fee_plans_delete": true, "invoices_create": true, "invoices_delete": true, "payments_edit": true, "payments_delete": true}'::jsonb), 1,
  'WFP1: the Warden Finance keys store once their View keys are on');
ROLLBACK;

-- 23) Scope is the property, not the block: a block-A Warden with Cash collection collects from a
--     block-B student of the same property; a block-B Warden without the toggle cannot; another
--     tenant's invoice is "not found"; another tenant's admin cannot touch the toggle.
BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-111111110e97','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110007','11111111-1111-1111-1111-1111111100a7','INV-PRM-CASH-B07', current_date, current_date + 7, 'ISSUED', 200000, 200000, 0, 200000);
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden block A, Cash collection on
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e97'), 1,
  'PRM-CASH: block-A Warden sees the block-B student''s dues (property scope)');
SELECT pg_temp.assert_eq(
  (SELECT (public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7301', '11111111-1111-1111-1111-111111110e97',
     'CASH', 1000)->>'replayed' = 'false')::int),
  1, 'PRM-CASH: block-A Warden collects from a block-B student of the same property');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7303',
  '22222222-2222-2222-2222-222222220e01', 'CASH', 1000)$sql$,
  'INVOICE_NOT_FOUND', 'PRM-CASH: a Tenant B invoice is not found (cross-tenant)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden block B, defaults
SELECT pg_temp.assert_hint($sql$SELECT public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7302',
  '11111111-1111-1111-1111-111111110e97', 'CASH', 1000)$sql$,
  'PAYMENT_FORBIDDEN', 'PRM-CASH: the block-B Warden without the toggle cannot collect from their own block');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices_view": false, "payments_create": false}'::jsonb
        WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011'$sql$),
  0, 'PRM-CASH: admin_B cannot change a Tenant A Warden''s cash collection');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- the block-B Warden on their own row (self-access)
SELECT pg_temp.assert_eq(pg_temp.affected(
  $sql$UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
        WHERE user_id='00000000-0000-0000-0000-000000000012' AND role='WARDEN'$sql$),
  0, 'PRM-CASH: a Warden cannot turn cash collection on for themself');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id = '11111111-1111-1111-1111-1111111b7301' AND recorded_by = '00000000-0000-0000-0000-000000000011'
    AND invoice_id = '11111111-1111-1111-1111-111111110e97'), 1, 'PRM-CASH: the property-scope collection recorded one payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE client_request_id IN ('11111111-1111-1111-1111-1111111b7302','11111111-1111-1111-1111-1111111b7303')), 0,
  'PRM-CASH: refused calls recorded nothing');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN'
    AND permissions @> '{"invoices_view": true, "payments_create": true}'::jsonb), 1,
  'PRM-CASH: the Tenant A toggle is unchanged');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.role_assignments
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000012' AND role='WARDEN'
    AND permissions = '{}'::jsonb), 1,
  'PRM-CASH: the block-B Warden is still on role defaults');
ROLLBACK;

-- 24) Raw-write hardening (20261209090100 §5): no client INSERT policy on payments /
--     deposit_ledger_entries / payment_orders for staff, and activate_allocation is not client
--     executable. A toggled Warden (and the Accountant) cannot write those rows directly or activate
--     a stay without a payment; the definer recording path still activates it.
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
  AND policyname IN ('payments_staff_insert', 'dep_ledger_staff_insert', 'porders_staff_insert')), 0,
  'PRM-CASH: the three staff INSERT policies are gone');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
  AND tablename IN ('payments', 'deposit_ledger_entries') AND cmd IN ('INSERT', 'ALL')), 0,
  'PRM-CASH: no client INSERT policy on payments / deposit_ledger_entries at all');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
  AND tablename = 'payment_orders' AND cmd IN ('INSERT', 'ALL')), 0,
  'PRM-CASH: no client INSERT policy on payment_orders (the student one went in 20261226090000)');
SELECT pg_temp.assert_eq((SELECT (NOT has_function_privilege('authenticated', 'public.activate_allocation(uuid)', 'EXECUTE')
                                  AND NOT has_function_privilege('anon', 'public.activate_allocation(uuid)', 'EXECUTE')
                                  AND has_function_privilege('service_role', 'public.activate_allocation(uuid)', 'EXECUTE'))::int), 1,
  'PRM-CASH: activate_allocation is executable by the service role only');
UPDATE public.allocations SET status='PENDING_PAYMENT' WHERE id='11111111-1111-1111-1111-1111111100a2';
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.payments (tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise, status, paid_at, recorded_by)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-111111110e02','','CASH', 615000, 'CAPTURED', now(), '00000000-0000-0000-0000-000000000011')$sql$,
  'PRM-CASH: toggled Warden cannot INSERT a raw payment');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, reference_type, description)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-1111111100a2','DEPOSIT_RECEIVED', 1500000, 'CREDIT', 'ALLOCATION', 'raw warden credit')$sql$,
  'PRM-CASH: toggled Warden cannot INSERT a deposit-ledger entry');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.payment_orders (tenant_id, property_id, student_id, invoice_id, created_by_user_id, provider, provider_order_ref, amount_paise, status, idempotency_key)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-111111110e02','00000000-0000-0000-0000-000000000011','razorpay','order_prm_cash_w', 615000, 'PENDING', 'test:order_prm_cash_w')$sql$,
  'PRM-CASH: toggled Warden cannot INSERT a payment order');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a2')$sql$,
  '42501', 'PRM-CASH: toggled Warden cannot activate a stay directly');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.payments (tenant_id, property_id, student_id, invoice_id, payment_number, mode, amount_paise, status, paid_at, recorded_by)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-111111110e02','','CASH', 615000, 'CAPTURED', now(), '00000000-0000-0000-0000-000000000013')$sql$,
  'PRM-CASH: the Accountant cannot INSERT a raw payment either');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.deposit_ledger_entries (tenant_id, property_id, student_id, allocation_id, entry_type, amount_paise, direction, reference_type, description)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-1111111100a2','DEPOSIT_RECEIVED', 1500000, 'CREDIT', 'ALLOCATION', 'raw accountant credit')$sql$,
  'PRM-CASH: ... nor a deposit-ledger entry');
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.payment_orders (tenant_id, property_id, student_id, invoice_id, created_by_user_id, provider, provider_order_ref, amount_paise, status, idempotency_key)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110002',
               '11111111-1111-1111-1111-111111110e02','00000000-0000-0000-0000-000000000013','razorpay','order_prm_cash_a', 615000, 'PENDING', 'test:order_prm_cash_a')$sql$,
  'PRM-CASH: ... nor a payment order');
SELECT pg_temp.assert_sqlstate($sql$SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a2')$sql$,
  '42501', 'PRM-CASH: ... nor activate a stay directly');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE invoice_id = '11111111-1111-1111-1111-111111110e02' AND amount_paise = 615000), 0, 'PRM-CASH: no raw payment was written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id = '11111111-1111-1111-1111-1111111100a2'), 0, 'PRM-CASH: no raw ledger entry was written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payment_orders WHERE provider_order_ref IN ('order_prm_cash_w', 'order_prm_cash_a')), 0, 'PRM-CASH: no raw payment order was written');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='PENDING_PAYMENT'), 1, 'PRM-CASH: the stay is still PENDING_PAYMENT');
-- Positive control: a real payment on the fee-plan invoice through the definer path activates the
-- stay once (the Warden's collection uses the same path).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
SELECT pg_temp.assert_eq(
  (SELECT (public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7401', '11111111-1111-1111-1111-111111110e02',
     'CASH', 100000, NULL, NULL, 'Rent instalment')->>'replayed' = 'false')::int),
  1, 'PRM-CASH: the toggled Warden records a real payment');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='ACTIVE'), 1, 'PRM-CASH: the recorded payment activates the stay');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 1, 'PRM-CASH: ... and credits the deposit once');
ROLLBACK;

-- 25) Receipt files (20261209090100 §6): receipts_finance_select needs payment-history access
--     (can_view_payments), or the caller recorded that payment and may still collect there. A toggled
--     Warden reads only the receipt of their own collection — not another payment's receipt at the
--     same property (another staff member's / an online payment), not a file whose name is no payment
--     id, nothing of another tenant — and loses even that when the toggle goes off. They cannot plant,
--     overwrite or delete a receipt. A Warden without the toggle reads none; the Accountant (defaults,
--     payments_view) reads every A1 receipt, and none once payments_view is off.
BEGIN;
INSERT INTO public.invoices (id, tenant_id, property_id, student_id, allocation_id, invoice_number, issue_date, due_date, status, subtotal_paise, total_paise, paid_paise, balance_paise)
VALUES ('11111111-1111-1111-1111-111111110e98','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-111111110007','11111111-1111-1111-1111-1111111100a7','INV-PRM-CASH-R07', current_date, current_date + 7, 'ISSUED', 200000, 200000, 0, 200000);
-- A payment the Warden did not take (recorded by Accountant_A) at the same property.
INSERT INTO public.payments (id, tenant_id, property_id, student_id, mode, amount_paise, status, recorded_by)
VALUES ('11111111-1111-1111-1111-11111111af98','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-111111110007','CASH', 1000, 'CAPTURED', '00000000-0000-0000-0000-000000000013');
UPDATE public.role_assignments SET permissions = '{"invoices_view": true, "payments_create": true}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
SELECT set_config('prm_cash.wpay',
  public.fn_record_cash_payment('11111111-1111-1111-1111-1111111b7501', '11111111-1111-1111-1111-111111110e98', 'CASH', 1000)->>'payment_id',
  true);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments
  WHERE id::text = current_setting('prm_cash.wpay') AND recorded_by = '00000000-0000-0000-0000-000000000011'), 1,
  'PRM-CASH: the toggled Warden recorded the payment whose receipt is planted below');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/' || current_setting('prm_cash.wpay') || '.html'),
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111af98.html'),
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/prm-cash-a1-receipt.html'),
  ('receipts', '22222222-2222-2222-2222-222222222222/22222222-2222-2222-2222-22222222a001/prm-cash-b1-receipt.html');
SET LOCAL storage.allow_delete_query = 'true';
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
  AND policyname = 'receipts_finance_select' AND qual LIKE '%can_view_payments%' AND qual NOT LIKE '%can_view_invoices%'), 1,
  'PRM-CASH: receipts_finance_select is gated on can_view_payments, not can_view_invoices');
SELECT pg_temp.assert_eq((SELECT (NOT has_function_privilege('anon', 'private.is_payment_recorder(uuid,uuid,uuid,text)', 'EXECUTE')
                                  AND has_function_privilege('authenticated', 'private.is_payment_recorder(uuid,uuid,uuid,text)', 'EXECUTE'))::int), 1,
  'PRM-CASH: is_payment_recorder is not executable by anon, executable by authenticated (policy use)');
SELECT pg_temp.assert_eq((SELECT CASE WHEN private.is_payment_recorder('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-11111111a001', 'not-a-uuid') THEN 1 ELSE 0 END), 0,
  'PRM-CASH: is_payment_recorder is false (no cast error) for a file name that is no payment id');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, Cash collection on
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/' || current_setting('prm_cash.wpay') || '.html'), 1,
  'PRM-CASH: toggled Warden reads the receipt of their own collection');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name = '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111af98.html'), 0,
  'PRM-CASH: ... but not the receipt of a payment someone else recorded at the same property');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 1,
  'PRM-CASH: ... nor any other A1 receipt file (no payment ledger through "View dues")');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0,
  'PRM-CASH: ... and no Tenant B receipt file');
SELECT pg_temp.assert_sqlstate($sql$INSERT INTO storage.objects (bucket_id, name) VALUES
  ('receipts', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/prm-cash-forged.html')$sql$,
  '42501', 'PRM-CASH: toggled Warden cannot plant a receipt file');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE storage.objects SET metadata = '{"forged":true}'
  WHERE bucket_id = 'receipts' AND name LIKE '11111111-1111-1111-1111-111111111111/%'$sql$), 0,
  'PRM-CASH: toggled Warden cannot overwrite a receipt file, not even their own');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$DELETE FROM storage.objects
  WHERE bucket_id = 'receipts' AND name LIKE '11111111-1111-1111-1111-111111111111/%'$sql$), 0,
  'PRM-CASH: toggled Warden cannot delete a receipt file');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden block B, defaults
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0,
  'PRM-CASH: a Warden without the toggle reads no receipt file');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, defaults (payments_view)
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/%'), 3,
  'PRM-CASH: the Accountant (payments_view) reads every A1 receipt file');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '22222222-2222-2222-2222-222222222222/%'), 0,
  'PRM-CASH: ... but no Tenant B receipt file (cross-tenant)');
RESET ROLE;
-- Toggle off: the Warden loses even the receipt of their own collection.
UPDATE public.role_assignments SET permissions = '{}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011' AND role='WARDEN';
-- payments_view off: the Accountant (who recorded af98 and may still collect, payments_create stays
-- on by default) keeps only the receipt of their own collection through the recorder branch.
UPDATE public.role_assignments SET permissions = '{"payments_view": false}'::jsonb
 WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013' AND role='ACCOUNTANT';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A, toggle off
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 0,
  'PRM-CASH: with Cash collection off the Warden reads no receipt file, not even their own');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, payments_view off
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/%'), 1,
  'PRM-CASH: an Accountant without payments_view reads only the receipt of their own collection');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'
  AND name LIKE '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/%'
  AND metadata IS DISTINCT FROM '{"forged":true}'::jsonb), 3,
  'PRM-CASH: the three A1 receipt files are unchanged and nothing was planted');
ROLLBACK;

-- =============================================================================
-- SECTION — RLS performance (20261208092900_rls_performance.sql, workstream B)
--   RLS-PERF-1  set-based hot-table policies (incl. the parent branches, gate_events and the chat
--               tables) show exactly the rows of the old per-row predicates, for every user that has a
--               role / student / guardian / platform row: on the seed plus extra gate-event and chat
--               rows (cross-tenant, wrong-property, wrong-block, left participant, non-owning student,
--               parent of another child), then again after revoking, re-scoping and switching flags
--               off. Every edge-case write is asserted to hit a row.
--   RLS-PERF-2  duplicate "students admin read" gone, admin access unchanged.
--   RLS-PERF-3  complaint-media / receipts typed match: exact spelling still required; positive controls
--               for the parent media helpers (canonical path allowed, re-spelled folders refused).
--   RLS-PERF-4  mechanical initPlan rewrite: nothing evaluates auth.* per row; KYC gate on the bell
--               query is an InitPlan; the set helpers are caller-only and not callable by anon/PUBLIC;
--               hot-table read policies / plans carry no per-row helper and no nested guardians tree;
--               the shape-bound helpers carry their COMMENT; hot-path indexes exist.
-- These blocks belong in supabase/tests/rls_tests.sql (they use its pg_temp helpers): merge them
-- together with the migration.
-- Fixtures (seed.sql): admin_A ..010, warden_A_blockA ..011, warden_A_blockB ..012, accountant_A ..013,
-- student_01 ..020, student_02 ..021, parent_01 ..040, parent_02 ..041, admin_B ..100.
-- =============================================================================

-- For each user: the ids visible through RLS (as authenticated) must be exactly the ids satisfying
-- the OLD SELECT policies, evaluated as postgres (no RLS) through the unchanged private helpers.
-- :U is replaced by the user id; the parent EXISTS branches are the old inline policy predicates
-- (now served by private.rls_my_guardian_student_ids).
CREATE OR REPLACE FUNCTION pg_temp.rlsperf_equivalence(_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  u        uuid;
  r        record;
  v_old    text;
  v_new    text;
  v_n_old  bigint;
  v_n_new  bigint;
  v_users  int := 0;
  v_tables int := 0;
  v_rows   bigint := 0;
BEGIN
  FOR u IN
    SELECT DISTINCT x FROM (
      SELECT user_id AS x FROM public.role_assignments
      UNION SELECT profile_id FROM public.students
      UNION SELECT profile_id FROM public.guardians
      UNION SELECT user_id FROM public.platform_role_assignments
    ) q WHERE x IS NOT NULL ORDER BY 1
  LOOP
    v_users := v_users + 1;
    FOR r IN
      SELECT * FROM (VALUES
        ('students', $p$
            private.has_tenant_role(:U, t.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
         OR public.fn_accountant_reads_student_rows(t.tenant_id, t.property_id)
         OR (private.is_guardian_of_student(:U, t.id) AND private.can_guardian_view_child_profile(:U, t.id))
         OR private.can_student_view_profile(:U, t.id)
         OR private.can_view_students(:U, t.tenant_id, t.property_id)$p$),
        ('attendance', $p$
            private.is_hostel_admin(:U, t.tenant_id, t.property_id)
         OR EXISTS (SELECT 1 FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
                     WHERE sg.student_id = t.student_id AND sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
                       AND g.portal_access_enabled IS TRUE AND g.profile_id = :U AND sg.can_view_attendance = true)
         OR private.can_student_view_attendance(:U, t.student_id)
         OR private.can_view_attendance(:U, t.tenant_id, t.property_id, t.block_id)$p$),
        ('invoices', $p$
            private.is_viewing_parent(:U, t.student_id)
         OR private.can_view_invoices(:U, t.tenant_id, t.property_id)
         OR private.can_student_view_finance(:U, t.student_id)$p$),
        ('payments', $p$
            private.can_view_payments(:U, t.tenant_id, t.property_id)
         OR private.can_student_view_finance(:U, t.student_id)
         OR private.is_viewing_parent(:U, t.student_id)$p$),
        ('complaints', $p$
            private.has_tenant_role(:U, t.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
         OR EXISTS (SELECT 1 FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
                     WHERE sg.student_id = t.student_id AND sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
                       AND g.portal_access_enabled IS TRUE AND sg.can_view_complaints = true AND g.profile_id = :U
                       AND g.deleted_at IS NULL)
         OR private.can_student_view_complaints(:U, t.student_id)
         OR private.can_view_complaints(:U, t.tenant_id, t.property_id)$p$),
        ('gate_passes', $p$
            private.is_hostel_admin(:U, t.tenant_id, t.property_id)
         OR EXISTS (SELECT 1 FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
                     WHERE sg.student_id = t.student_id AND sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
                       AND g.portal_access_enabled IS TRUE AND g.profile_id = :U AND sg.can_view_gate_events = true)
         OR private.can_student_view_gate_passes(:U, t.student_id)
         OR private.can_view_gate_passes(:U, t.tenant_id, t.property_id)$p$),
        ('allocations', $p$
            private.has_tenant_role(:U, t.tenant_id, 'ACCOUNTANT'::public.app_role)
         OR private.has_tenant_role(:U, t.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
         OR EXISTS (SELECT 1 FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
                     WHERE sg.student_id = t.student_id AND sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
                       AND g.portal_access_enabled IS TRUE AND g.profile_id = :U)
         OR private.can_student_view_profile(:U, t.student_id)
         OR private.can_view_allocations(:U, t.tenant_id, t.property_id)$p$),
        ('gate_events', $p$
            private.is_hostel_admin(:U, t.tenant_id, t.property_id)
         OR (t.student_id IS NOT NULL
             AND EXISTS (SELECT 1 FROM public.student_guardians sg JOIN public.guardians g ON g.id = sg.guardian_id
                          WHERE sg.student_id = t.student_id AND sg.unlinked_at IS NULL AND sg.portal_access_enabled IS TRUE
                            AND g.portal_access_enabled IS TRUE AND g.profile_id = :U AND sg.can_view_gate_events = true))
         OR (t.student_id IS NOT NULL AND private.can_student_view_gate_passes(:U, t.student_id))
         OR private.can_manage_gate_events(:U, t.tenant_id, t.property_id)$p$),
        ('messages', $p$
            private.can_access_conversation(:U, t.conversation_id)$p$),
        ('conversations', $p$
            private.has_tenant_role(:U, t.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
         OR private.warden_can_read_property(:U, t.tenant_id, t.property_id)
         OR private.can_access_conversation(:U, t.id)$p$),
        ('conversation_participants', $p$
            private.has_tenant_role(:U, t.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
         OR private.can_access_conversation(:U, t.conversation_id)$p$),
        ('notifications', $p$
            t.recipient_user_id = :U
        AND (t.event_type = ANY (ARRAY['KYC_APPROVED', 'KYC_REJECTED']) OR private.is_student_kyc_verified(:U))$p$)
      ) AS v(tbl, old_pred)
    LOOP
      IF v_users = 1 THEN v_tables := v_tables + 1; END IF;
      RESET ROLE;
      -- as postgres (no RLS); claims set because fn_accountant_reads_student_rows reads auth.uid()
      PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
      EXECUTE format('SELECT md5(coalesce(string_agg(t.id::text, '','' ORDER BY t.id), '''')), count(*) FROM public.%I t WHERE %s',
                     r.tbl, replace(r.old_pred, ':U', quote_literal(u) || '::uuid'))
         INTO v_old, v_n_old;
      PERFORM set_config('role', 'authenticated', true);
      EXECUTE format('SELECT md5(coalesce(string_agg(t.id::text, '','' ORDER BY t.id), '''')), count(*) FROM public.%I t', r.tbl)
         INTO v_new, v_n_new;
      RESET ROLE;
      IF v_old IS DISTINCT FROM v_new THEN
        RAISE EXCEPTION 'ASSERT FAIL [RLS-PERF-1 %: % for user %]: RLS shows % rows, old predicate % rows (different sets)',
          _label, r.tbl, u, v_n_new, v_n_old;
      END IF;
      v_rows := v_rows + v_n_new;
    END LOOP;
  END LOOP;
  IF v_users = 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL [RLS-PERF-1 %]: no users found (seed missing?)', _label;
  END IF;
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'ASSERT FAIL [RLS-PERF-1 %]: no visible rows at all (fixtures missing?)', _label;
  END IF;
  RAISE NOTICE 'OK  [RLS-PERF-1 %] % users x % tables: RLS rows = old-predicate rows (% visible rows compared)',
    _label, v_users, v_tables, v_rows;
END $$;

-- Extra rows for the tables the seed leaves empty: gate events (block A, block B, property A2 without a
-- block, a visitor row with no student, Tenant B) and conversations with active / left participants, a
-- student who does not own the conversation's student, a parent of another child and a staff member of
-- the other tenant (can_access_conversation is false for the last three).
CREATE OR REPLACE FUNCTION pg_temp.rlsperf_fixtures() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.visitors (id, tenant_id, property_id, host_student_id, name, phone, purpose, status)
  VALUES ('11111111-1111-1111-1111-11111111fe01','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
          '11111111-1111-1111-1111-111111110001','Perf Visitor','+911000009998','Perf test','APPROVED');
  INSERT INTO public.gate_events (tenant_id, property_id, block_id, student_id, visitor_id, direction, method, recorded_by, idempotency_key)
  VALUES
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b001',
     '11111111-1111-1111-1111-111111110001',NULL,'OUT','MANUAL','00000000-0000-0000-0000-000000000011','rlsperf-ge-1'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111b002',
     '11111111-1111-1111-1111-111111110002',NULL,'OUT','MANUAL','00000000-0000-0000-0000-000000000012','rlsperf-ge-2'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',NULL,
     '11111111-1111-1111-1111-111111110009',NULL,'OUT','MANUAL','00000000-0000-0000-0000-000000000010','rlsperf-ge-3'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',NULL,
     NULL,'11111111-1111-1111-1111-11111111fe01','OUT','MANUAL','00000000-0000-0000-0000-000000000011','rlsperf-ge-4'),
    ('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001',NULL,
     '22222222-2222-2222-2222-222222220001',NULL,'OUT','MANUAL','00000000-0000-0000-0000-000000000100','rlsperf-ge-5');

  INSERT INTO public.conversations (id, tenant_id, property_id, conversation_type, student_id, subject, created_by)
  VALUES
    ('11111111-1111-1111-1111-11111111fc01','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'PARENT_WARDEN','11111111-1111-1111-1111-111111110001','Perf parent chat','00000000-0000-0000-0000-000000000040'),
    ('11111111-1111-1111-1111-11111111fc02','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001',
     'STUDENT_WARDEN','11111111-1111-1111-1111-111111110002','Perf student chat','00000000-0000-0000-0000-000000000021'),
    ('11111111-1111-1111-1111-11111111fc03','11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002',
     'PARENT_WARDEN','11111111-1111-1111-1111-111111110009','Perf property A2 chat','00000000-0000-0000-0000-000000000014'),
    ('22222222-2222-2222-2222-22222222fc01','22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001',
     'PARENT_WARDEN','22222222-2222-2222-2222-222222220001','Perf Tenant B chat','00000000-0000-0000-0000-000000000102');
  INSERT INTO public.conversation_participants (tenant_id, conversation_id, user_id, participant_role, left_at)
  VALUES
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc01','00000000-0000-0000-0000-000000000040','PARENT', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc01','00000000-0000-0000-0000-000000000011','WARDEN', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc01','00000000-0000-0000-0000-000000000012','WARDEN', now()),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc01','00000000-0000-0000-0000-000000000041','PARENT', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc01','00000000-0000-0000-0000-000000000100','HOSTEL_ADMIN', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc02','00000000-0000-0000-0000-000000000021','STUDENT', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc02','00000000-0000-0000-0000-000000000020','STUDENT', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc02','00000000-0000-0000-0000-000000000012','WARDEN', NULL),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111fc03','00000000-0000-0000-0000-000000000014','HOSTEL_ADMIN', NULL),
    ('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222fc01','00000000-0000-0000-0000-000000000102','PARENT', NULL),
    ('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222fc01','00000000-0000-0000-0000-000000000100','HOSTEL_ADMIN', NULL);
  INSERT INTO public.messages (tenant_id, property_id, conversation_id, sender_user_id, message_type, body)
  VALUES
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111fc01',
     '00000000-0000-0000-0000-000000000040','TEXT','perf 1'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111fc01',
     '00000000-0000-0000-0000-000000000011','TEXT','perf 2'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','11111111-1111-1111-1111-11111111fc02',
     '00000000-0000-0000-0000-000000000021','TEXT','perf 3'),
    ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a002','11111111-1111-1111-1111-11111111fc03',
     '00000000-0000-0000-0000-000000000014','TEXT','perf 4'),
    ('22222222-2222-2222-2222-222222222222','22222222-2222-2222-2222-22222222a001','22222222-2222-2222-2222-22222222fc01',
     '00000000-0000-0000-0000-000000000102','TEXT','perf 5');
END $$;

-- ---------- RLS-PERF-1: equivalence on the fixtures, then on edge cases ----------
BEGIN;
SELECT pg_temp.rlsperf_fixtures();
SELECT pg_temp.rlsperf_equivalence('fixtures');

-- Edge cases, all in this transaction (students.property_id is NOT NULL, so there is no student row
-- without a property to test):
--   * warden A (Block A) explicitly loses students_view, complaints and gate_events, keeps
--     attendance_view;
--   * warden B's assignment is revoked (revoked_at => inactive, BWR-1);
--   * admin A2 becomes a property-scoped HOSTEL_ADMIN of property A1 only (wrong property: A2 rows,
--     incl. its own conversation, must disappear exactly as before);
--   * student 02 switches student_profile_view / student_finance_view / student_gate_passes_view off;
--   * parent 01's guardian links lose portal access (portal_access_enabled = false);
--   * parent 02's guardian row is soft-deleted; parent 03's link is unlinked (unlinked_at set);
--   * an attendance row with no block.
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.role_assignments
     SET permissions = '{"students_view": false, "complaints": false, "gate_events": false, "attendance_view": true}'::jsonb
   WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN'$sql$), 1,
  'RLS-PERF-1 edge: warden A permissions changed');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.role_assignments SET revoked_at = now()
   WHERE user_id = '00000000-0000-0000-0000-000000000012' AND role = 'WARDEN'$sql$), 1,
  'RLS-PERF-1 edge: warden B revoked');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.role_assignments SET property_id = '11111111-1111-1111-1111-11111111a001'
   WHERE user_id = '00000000-0000-0000-0000-000000000014' AND role = 'HOSTEL_ADMIN'$sql$), 1,
  'RLS-PERF-1 edge: admin A2 property-scoped');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.role_assignments
     SET permissions = '{"student_profile_view": false, "student_finance_view": false, "student_gate_passes_view": false}'::jsonb
   WHERE user_id = '00000000-0000-0000-0000-000000000021' AND role = 'STUDENT'$sql$), 1,
  'RLS-PERF-1 edge: student 02 flags off');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.student_guardians sg SET portal_access_enabled = false
    FROM public.guardians g
   WHERE g.id = sg.guardian_id AND g.profile_id = '00000000-0000-0000-0000-000000000040'$sql$), 1,
  'RLS-PERF-1 edge: parent 01 portal off');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.guardians SET deleted_at = now() WHERE profile_id = '00000000-0000-0000-0000-000000000041'$sql$), 1,
  'RLS-PERF-1 edge: parent 02 guardian soft-deleted');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.student_guardians sg SET unlinked_at = now()
    FROM public.guardians g
   WHERE g.id = sg.guardian_id AND g.profile_id = '00000000-0000-0000-0000-000000000042'$sql$), 1,
  'RLS-PERF-1 edge: parent 03 unlinked');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.attendance SET block_id = NULL
   WHERE id = (SELECT id FROM public.attendance WHERE tenant_id = '11111111-1111-1111-1111-111111111111'
                  AND block_id IS NOT NULL ORDER BY id LIMIT 1)$sql$), 1,
  'RLS-PERF-1 edge: an attendance row without a block');
SELECT pg_temp.rlsperf_equivalence('edge cases');
ROLLBACK;

-- ---------- RLS-PERF-2: duplicate admin read policy ----------
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'students'
  AND policyname = 'students admin read'), 0, 'RLS-PERF-2: duplicate "students admin read" dropped');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- HOSTEL_ADMIN Tenant A
SELECT pg_temp.assert_ge((SELECT count(*) FROM public.students WHERE tenant_id = '11111111-1111-1111-1111-111111111111'), 15,
  'RLS-PERF-2: admin A still reads its tenant''s students (through "students admin write")');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE tenant_id = '22222222-2222-2222-2222-222222222222'), 0,
  'RLS-PERF-2: admin A still reads no Tenant B students');
RESET ROLE;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE profile_id = '00000000-0000-0000-0000-000000000021'), 0,
  'RLS-PERF-2: a student still cannot read a peer''s row');
RESET ROLE;
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students), 0, 'RLS-PERF-2: anon reads no students (and no error)');
RESET ROLE;
ROLLBACK;

-- ---------- RLS-PERF-3: storage typed match keeps the exact spelling ----------
BEGIN;
-- A complaint by Student 01 created just now (inside the 10-minute creator window).
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by)
VALUES ('11111111-1111-1111-1111-11111111cc81', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-PERF-0001', 'Perf test', 'Typed storage match', 'OPEN', now() + interval '1 day',
        '00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq(private.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/a.jpg')::int, 1,
  'RLS-PERF-3: creator may still remove a fresh photo (canonical path)');
SELECT pg_temp.assert_eq(private.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111CC81/a.jpg')::int, 0,
  'RLS-PERF-3: an upper-case complaint folder is still not the same folder');
SELECT pg_temp.assert_eq(private.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/not-a-uuid/a.jpg')::int, 0,
  'RLS-PERF-3: a malformed complaint folder is "no match", not a cast error');
-- Parent media helpers, with a positive control: parent 01 is a linked, portal-enabled guardian of
-- student 01 with can_view_complaints / can_create_complaints (set explicitly here), and complaint cc82
-- below is one the parent raised (attach requires created_by = parent).
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.student_guardians sg
     SET portal_access_enabled = true, unlinked_at = NULL, can_view_complaints = true, can_create_complaints = true
    FROM public.guardians g
   WHERE g.id = sg.guardian_id AND g.profile_id = '00000000-0000-0000-0000-000000000040'
     AND sg.student_id = '11111111-1111-1111-1111-111111110001'$sql$), 1,
  'RLS-PERF-3: parent 01 link to student 01 set up');
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.guardians SET portal_access_enabled = true, deleted_at = NULL
   WHERE profile_id = '00000000-0000-0000-0000-000000000040'$sql$), 1,
  'RLS-PERF-3: parent 01 guardian row enabled');
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number, title, description,
                               status, sla_due_at, created_by)
VALUES ('11111111-1111-1111-1111-11111111cc82', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id = '11111111-1111-1111-1111-11111111a001' AND deleted_at IS NULL ORDER BY name LIMIT 1),
        'C-PERF-0002', 'Perf test (parent)', 'Typed storage match, parent upload', 'OPEN', now() + interval '1 day',
        '00000000-0000-0000-0000-000000000040');
-- view: the document rule is true for cc81, the canonical media path agrees, re-spellings do not
SELECT pg_temp.assert_eq(private.can_guardian_view_complaint_document('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-11111111cc81', '11111111-1111-1111-1111-111111111111')::int, 1,
  'RLS-PERF-3: positive control: parent 01 may view complaint cc81 documents');
SELECT pg_temp.assert_eq(private.can_guardian_view_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/a.jpg')::int, 1,
  'RLS-PERF-3: parent reads the canonical complaint photo path');
SELECT pg_temp.assert_eq(private.can_guardian_view_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111CC81/a.jpg')::int, 0,
  'RLS-PERF-3: an upper-case complaint folder is still rejected for parents (view)');
SELECT pg_temp.assert_eq(private.can_guardian_view_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/{11111111-1111-1111-1111-11111111cc81}/a.jpg')::int, 0,
  'RLS-PERF-3: a braced uuid folder is still rejected for parents (view)');
SELECT pg_temp.assert_eq(private.can_guardian_view_complaint_media('00000000-0000-0000-0000-000000000041',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/a.jpg')::int, 0,
  'RLS-PERF-3: a parent of another child cannot read the canonical path');
-- attach: the document rule is true for cc82, the canonical media path agrees, re-spellings do not
SELECT pg_temp.assert_eq(private.can_guardian_attach_complaint_document('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-11111111cc82', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::int, 1,
  'RLS-PERF-3: positive control: parent 01 may attach to complaint cc82');
SELECT pg_temp.assert_eq(private.can_guardian_attach_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc82/a.jpg')::int, 1,
  'RLS-PERF-3: parent uploads to the canonical complaint folder');
SELECT pg_temp.assert_eq(private.can_guardian_attach_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111CC82/a.jpg')::int, 0,
  'RLS-PERF-3: an upper-case complaint folder is still rejected for parents (attach)');
SELECT pg_temp.assert_eq(private.can_guardian_attach_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/{11111111-1111-1111-1111-11111111cc82}/a.jpg')::int, 0,
  'RLS-PERF-3: a braced uuid folder is still rejected for parents (attach)');
SELECT pg_temp.assert_eq(private.can_guardian_attach_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/not-a-uuid/a.jpg')::int, 0,
  'RLS-PERF-3: a malformed complaint folder is "no match" for parents (attach)');
-- portal off: the same canonical paths are refused
SELECT pg_temp.assert_ge(pg_temp.affected($sql$
  UPDATE public.student_guardians sg SET portal_access_enabled = false
    FROM public.guardians g
   WHERE g.id = sg.guardian_id AND g.profile_id = '00000000-0000-0000-0000-000000000040'
     AND sg.student_id = '11111111-1111-1111-1111-111111110001'$sql$), 1,
  'RLS-PERF-3: parent 01 portal access switched off');
SELECT pg_temp.assert_eq((private.can_guardian_view_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/a.jpg')
  OR private.can_guardian_attach_complaint_media('00000000-0000-0000-0000-000000000040',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc82/a.jpg'))::int, 0,
  'RLS-PERF-3: portal access off refuses the canonical paths');
-- Storage policy: the owning student reads the canonical object and not the re-spelled ones.
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/perf-lower.jpg'),
  ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111CC81/perf-upper.jpg'),
  ('complaint-media', '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/not-a-uuid/perf-bad.jpg');
SELECT set_config('perf.expect', (private.can_student_view_complaints('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111110001') OR private.can_delete_own_recent_complaint_media('00000000-0000-0000-0000-000000000020',
  '11111111-1111-1111-1111-111111111111/11111111-1111-1111-1111-11111111a001/11111111-1111-1111-1111-11111111cc81/perf-lower.jpg'))::int::text, true);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media' AND name LIKE '%/perf-lower.jpg'),
  current_setting('perf.expect')::bigint, 'RLS-PERF-3: canonical complaint photo readable exactly as before');
SELECT pg_temp.assert_eq((SELECT count(*) FROM storage.objects WHERE bucket_id = 'complaint-media'
  AND (name LIKE '%/perf-upper.jpg' OR name LIKE '%/perf-bad.jpg')), 0,
  'RLS-PERF-3: re-spelled / malformed complaint folders stay unreadable for the student');
RESET ROLE;
ROLLBACK;

-- ---------- RLS-PERF-4: structure ----------
BEGIN;
-- No policy in public / storage evaluates auth.uid() / auth.jwt() / auth.role() per row.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_policies
   WHERE schemaname IN ('public', 'storage')
     AND regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
                        '\( SELECT auth\.(uid|jwt|role)\(\) AS \1\)', '', 'g') ~ '\mauth\.(uid|jwt|role)\(\)'),
  0, 'RLS-PERF-4: every auth.* call in public/storage policies is an InitPlan');
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'notifications' AND policyname = 'notifications recipient read'
     AND qual ~ '\( SELECT (private\.)?is_student_kyc_verified\(\( SELECT auth\.uid\(\) AS uid\)\)'),
  1, 'RLS-PERF-4: the bell query''s KYC gate runs once per statement');
-- No hot-table SELECT policy calls a per-row staff/student helper any more.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename IN ('students', 'attendance', 'invoices', 'payments', 'complaints', 'gate_passes', 'allocations')
     AND cmd IN ('SELECT', 'ALL')
     AND qual ~ '\m(has_tenant_role|is_hostel_admin|can_view_[a-z_]+|can_student_view_[a-z_]+|is_viewing_parent|is_guardian_of_student|fn_accountant_reads_student_rows)\('),
  0, 'RLS-PERF-4: hot-table read policies use the set helpers');
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename IN ('gate_events', 'messages', 'conversations', 'conversation_participants')
     AND cmd = 'SELECT'
     AND qual ~ '\m(is_hostel_admin|can_manage_gate_events|can_student_view_[a-z_]+|can_access_conversation)\('),
  0, 'RLS-PERF-4: gate_events / chat read policies use the set helpers');
-- The parent branches no longer expand the nested guardians / student_guardians RLS.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_policies
   WHERE schemaname = 'public'
     AND tablename IN ('students', 'attendance', 'invoices', 'payments', 'complaints', 'gate_passes', 'allocations',
                       'gate_events', 'messages', 'conversations', 'conversation_participants')
     AND cmd IN ('SELECT', 'ALL')
     AND qual ~ '\m(student_guardians|guardians)\M'),
  0, 'RLS-PERF-4: no hot-table read policy reads guardians / student_guardians inline');
-- The helpers the sets depend on carry the body-shape COMMENT.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_proc p
   WHERE ((p.pronamespace = 'private'::regnamespace AND p.proname IN (
            'has_tenant_role', 'is_hostel_admin', 'has_operational_permission_property', 'has_operational_permission_scope',
            'has_role_permission', 'has_finance_permission', 'can_view_students', 'can_view_allocations',
            'can_view_complaints', 'can_view_gate_passes', 'can_view_invoices', 'can_view_payments',
            'can_view_attendance', 'can_manage_gate_events', 'is_owning_student', 'can_student_view_profile',
            'can_student_view_attendance', 'can_student_view_finance', 'can_student_view_complaints',
            'can_student_view_gate_passes', 'is_viewing_parent', 'is_guardian_of_student',
            'can_guardian_view_child_profile', 'can_access_conversation'))
       OR (p.pronamespace = 'public'::regnamespace AND p.proname = 'fn_accountant_reads_student_rows'))
     AND coalesce(obj_description(p.oid, 'pg_proc'), '') NOT LIKE '%RLS-PERF shape (20261208092900):%'),
  0, 'RLS-PERF-4: every shape-bound helper states the invariant in its COMMENT');
-- Set helpers: private, caller-only (no uuid argument), not executable by PUBLIC / anon.
SELECT pg_temp.assert_eq((
  SELECT count(*) FROM pg_proc p
   WHERE p.pronamespace = 'private'::regnamespace AND p.proname LIKE 'rls\_my\_%'
     AND p.prosecdef AND NOT ('uuid'::regtype = ANY (p.proargtypes::oid[]))
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND p.proconfig @> ARRAY['search_path=""']), 6,
  'RLS-PERF-4: the 6 set helpers are private, caller-only, authenticated-only, pinned search_path');
-- The plan of an admin students read has no per-row helper call.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
DO $$
DECLARE v_plan text := '';
        l text;
BEGIN
  FOR l IN EXECUTE 'EXPLAIN SELECT id FROM public.students' LOOP v_plan := v_plan || l || E'\n'; END LOOP;
  IF v_plan ~ '(can_view_students|has_tenant_role|can_student_view_profile|is_guardian_of_student)\(' THEN
    RAISE EXCEPTION 'ASSERT FAIL [RLS-PERF-4: students plan still calls a helper per row]: %', v_plan;
  END IF;
  RAISE NOTICE 'OK  [RLS-PERF-4: students read plan uses set membership]';
END $$;
RESET ROLE;
-- A parent's reads of the rewritten tables carry neither a per-row helper nor the nested
-- guardians / student_guardians trees.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040');
DO $$
DECLARE v_plan text;
        l text;
        t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance', 'complaints', 'gate_passes', 'allocations', 'gate_events', 'messages'] LOOP
    v_plan := '';
    FOR l IN EXECUTE format('EXPLAIN SELECT id FROM public.%I', t) LOOP v_plan := v_plan || l || E'\n'; END LOOP;
    IF v_plan ~ '\m(student_guardians|guardians)\M'
       OR v_plan ~ '(is_hostel_admin|can_manage_gate_events|can_student_view_[a-z_]+|can_access_conversation|can_view_[a-z_]+)\(' THEN
      RAISE EXCEPTION 'ASSERT FAIL [RLS-PERF-4: parent % plan still has a per-row helper or a guardians tree]: %', t, v_plan;
    END IF;
  END LOOP;
  RAISE NOTICE 'OK  [RLS-PERF-4: parent read plans use set membership only]';
END $$;
RESET ROLE;
-- Hot-path indexes (findings 10 / 11).
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
  'idx_gate_events_pass_dir_time', 'idx_complaint_comments_complaint_created', 'idx_complaint_comments_property_created',
  'idx_tenant_memberships_user_status', 'idx_deposit_ledger_student_created', 'idx_refunds_student_initiated',
  'idx_payments_property_created_at', 'idx_invoices_property_issue_date', 'idx_invoices_property_created_at',
  'idx_refunds_property_initiated_at', 'idx_complaints_property_created_at', 'idx_students_profile_id')), 12,
  'RLS-PERF-4: hot-path indexes exist');
ROLLBACK;

-- =============================================================================
-- SECTION — CMP1: complaints immutable once raised + automatic priority
--   20261209090000_complaints_immutable_auto_priority.sql
-- Style and helpers of supabase/tests/rls_tests.sql: pg_temp.assume / assume_anon / assume_service /
-- assert_eq / assert_sqlstate / assert_hint (assert_hint and assume_service are defined earlier in
-- rls_tests.sql). Fixtures from seed.sql: ..ca01 (A1 / block A, OPEN, Student 01), ..ca05 (A1 /
-- block A, RESOLVED inside the reopen window, Student 03 = profile ..022), admin_A ..010,
-- Warden A (block A) ..011, accountant_A ..013, Student 01 ..020, parent_01 ..040, admin_B ..100.
-- Extra rows (cmp1 complaints, a scratch room) are inserted as the superuser and rolled back.
-- MERGE NOTE: the existing B22 block in rls_tests.sql expects pre-CMP1 behaviour in FIVE places.
--   See the "B22 merge patch" section at the end of this file for the exact replacement text.
-- =============================================================================

-- ---------- classifier (pure function) ----------------------------------------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fire in room', 'Smoke near the switchboard', 'LOW') = 'URGENT')::int, 1,
  'CMP1: safety words are URGENT whatever the category default');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Phone', 'My phone was stolen from my room', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: theft is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Power cut', 'No electricity since morning', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a utility outage is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Water leak', 'Bathroom tap leaking', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: a leak is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Cockroaches', 'Lots of cockroaches in the mess', 'LOW') = 'HIGH')::int, 1,
  'CMP1: pests are HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'Ceiling fan not working', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: common maintenance is MEDIUM over a LOW category');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'Ceiling fan not working', 'HIGH') = 'HIGH')::int, 1,
  'CMP1: the category default is the floor for maintenance');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Suggestion', 'Please add more variety in breakfast', 'MEDIUM') = 'LOW')::int, 1,
  'CMP1: a suggestion is LOW');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Suggestion', 'Please add more variety in breakfast', 'LOW') = 'LOW')::int, 1,
  'CMP1: a suggestion in a LOW category is LOW');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Suggestion: improve lighting near the gate', '', 'URGENT') = 'URGENT')::int, 1,
  'CMP1: a LOW match keeps an URGENT category default (owner-set floor)');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Suggestion: improve lighting near the gate', '', 'HIGH') = 'HIGH')::int, 1,
  'CMP1: a LOW match keeps a HIGH category default');
-- Harmless senses of alarm words (priority can't be corrected later, so these must not escalate).
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Security deposit refund pending', '', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: "security deposit" is not a security issue (category default)');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Shower', 'No water pressure in shower', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: "no water pressure" is maintenance, not an outage');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Noise', 'I am sick of the noise', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: "sick of" is not an illness');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'No fire, just a burnt smell from the fan', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: a negated "no fire" is not URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Tap', 'Not an emergency but the tap drips', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: "not an emergency" is not URGENT');
-- Real alarms still escalate.
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Smoke', 'There is no fire but lots of smoke', 'LOW') = 'URGENT')::int, 1,
  'CMP1: smoke stays URGENT even next to a negated fire');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Safety', 'There is no fire extinguisher on our floor', 'LOW') = 'URGENT')::int, 1,
  'CMP1: a missing fire extinguisher is not treated as a negation');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Water', 'No water since morning', 'LOW') = 'URGENT')::int, 1,
  'CMP1: no water since morning is an outage (URGENT)');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Water', 'No water in the bathroom', 'LOW') = 'HIGH')::int, 1,
  'CMP1: no water in one bathroom is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Unwell', 'I am feeling sick and have fever', 'LOW') = 'HIGH')::int, 1,
  'CMP1: illness is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Gate', 'No security at the gate after 10pm', 'LOW') = 'HIGH')::int, 1,
  'CMP1: a missing guard is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Guard', 'The security guard was sleeping at night', 'LOW') = 'HIGH')::int, 1,
  'CMP1: a security guard lapse is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Paint', 'Wall paint peeling, not urgent', 'MEDIUM') = 'LOW')::int, 1,
  'CMP1: cosmetic is LOW');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Hello', 'Just saying hi', 'URGENT') = 'URGENT')::int, 1,
  'CMP1: no keyword falls back to the category default');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Hello', 'Just saying hi', NULL) = 'MEDIUM')::int, 1,
  'CMP1: no keyword and no category default is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Suggestion: fix the leaking tap', '', 'LOW') = 'HIGH')::int, 1,
  'CMP1: the highest tier wins over polite wording');
-- Classifier regression set: realistic hostel complaints (title, description, category default).
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Security deposit refund pending', '', 'URGENT') = 'MEDIUM')::int, 1,
  'CMP1: a deposit question filed under the URGENT Security category is a MEDIUM finance query');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Security deposit refund pending', '', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: a deposit question is a MEDIUM finance query even in a LOW category');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Socket', 'No power in one socket', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: no power in one socket is a local MEDIUM fault, not an outage');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Socket', 'No power in one socket', 'HIGH') = 'MEDIUM')::int, 1,
  'CMP1: one dead socket stays MEDIUM under the HIGH Electrical category');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Deposit', 'Security deposit not refunded', 'URGENT') = 'MEDIUM')::int, 1,
  'CMP1: security deposit not refunded is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fees', 'Fees receipt wrong', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: a wrong fees receipt is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Receipt', 'Please get current month fee receipt', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: get current month is not an electric current');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Bill', 'Electricity bill overcharged this month', 'HIGH') = 'MEDIUM')::int, 1,
  'CMP1: an electricity bill query is MEDIUM, not an Electrical HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Power', 'Power cut charges added to my bill', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: a finance word keeps an unscoped power cut out of URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fee', 'Emergency: need fee payment extension', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: emergency next to a finance word is not URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Theft', 'My fee money was stolen from my cupboard', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: theft stays URGENT next to a finance word');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'Fan not working in my room', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: fan not working in my room is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'Fan not working in my room', 'HIGH') = 'HIGH')::int, 1,
  'CMP1: without a single-fixture word the Electrical HIGH floor is kept');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Light', 'One light not working in the corridor', 'HIGH') = 'MEDIUM')::int, 1,
  'CMP1: one light is a local MEDIUM fault under the Electrical category');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Bulb', 'My room''s bulb fused', 'HIGH') = 'MEDIUM')::int, 1,
  'CMP1: my room''s bulb is a local MEDIUM fault');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Wifi', 'Wifi slow', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: slow wifi is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Mess', 'Mess food stale', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: stale mess food is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Food poisoning', 'Food poisoning, many students vomiting', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: food poisoning with many students vomiting is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Unwell', 'Many students vomiting after dinner', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: many students vomiting is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Kitchen', 'Gas smell in kitchen', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a gas smell is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Switchboard', 'Sparks from switchboard', 'HIGH') = 'URGENT')::int, 1,
  'CMP1: sparks from a switchboard are URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Socket', 'A socket is sparking', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a single sparking socket is still URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Shock', 'Getting current from the switch near my bed', 'HIGH') = 'URGENT')::int, 1,
  'CMP1: getting current from a switch is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Water', 'No water in entire hostel since morning', 'HIGH') = 'URGENT')::int, 1,
  'CMP1: a hostel-wide water outage is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Power cut', 'Power cut in the whole hostel', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a hostel-wide power cut is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Water', 'No water on the whole 3rd floor', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: a whole-floor water outage is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('No power', 'No power in my room since evening', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: no power in one room is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Tap', 'Tap leaking', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: a leaking tap is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Toilet', 'Toilet flush not working', 'LOW') = 'MEDIUM')::int, 1,
  'CMP1: a flush not working is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Laptop', 'Someone stole my laptop', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a stolen laptop is URGENT (theft)');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Seniors', 'Senior students ragging', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: ragging is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fight', 'Two students fighting in the corridor, one is bleeding', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a fight with bleeding is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Roommate', 'My roommate fainted and is unconscious', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: an unconscious student is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Lift', 'Lift stuck between floors with two students inside', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a stuck lift is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Bathroom', 'Pipe burst and the bathroom is flooding', 'HIGH') = 'URGENT')::int, 1,
  'CMP1: a burst pipe flooding the bathroom is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Fan', 'Ceiling fan fell on my bed', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a fallen ceiling fan is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Security', 'Security breach: outsiders entered the girls block at night', 'MEDIUM') = 'URGENT')::int, 1,
  'CMP1: a security breach is URGENT');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Guard', 'No security guard at the main gate at night', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: a missing security guard is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Door', 'Room door lock broken', 'LOW') = 'HIGH')::int, 1,
  'CMP1: a broken room door lock is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Bed bugs', 'Bed bugs in my mattress', 'LOW') = 'HIGH')::int, 1,
  'CMP1: bed bugs are HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Mosquitoes', 'Too many mosquitoes in the room', 'LOW') = 'HIGH')::int, 1,
  'CMP1: mosquitoes are HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Snake', 'Snake seen near block B stairs', 'MEDIUM') = 'HIGH')::int, 1,
  'CMP1: a snake sighting is HIGH');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Washroom', 'Washroom not cleaned for 3 days', 'MEDIUM') = 'MEDIUM')::int, 1,
  'CMP1: an uncleaned washroom is MEDIUM');
SELECT pg_temp.assert_eq((public.fn_complaint_classify_priority('Menu', 'Please add paneer to the Sunday menu', 'MEDIUM') = 'LOW')::int, 1,
  'CMP1: a menu request is LOW');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT public.fn_complaint_classify_priority('a', 'b', NULL)$sql$, '42501',
  'CMP1: anon cannot call the classifier');
ROLLBACK;

-- ---------- insert: client priority ignored, SLA trigger no longer overrides MEDIUM ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number,
                               title, description, priority, sla_due_at)
VALUES ('11111111-1111-1111-1111-11111111cd01', '11111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-11111111a001', '11111111-1111-1111-1111-11111111b001',
        '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' AND name='Furniture'),
        '', 'Suggestion', 'Please add more variety in breakfast', 'URGENT', now());
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number,
                               title, description, priority, sla_due_at)
VALUES ('11111111-1111-1111-1111-11111111cd02', '11111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-11111111a001', '11111111-1111-1111-1111-11111111b001',
        '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' AND name='Furniture'),
        '', 'Chair', 'My chair is broken', 'LOW', now());
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cd01' AND priority='LOW'), 1,
  'CMP1: a client-sent URGENT is replaced by the classifier (LOW suggestion)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cd02' AND priority='MEDIUM'), 1,
  'CMP1: MEDIUM maintenance in a LOW-default category stays MEDIUM (SLA trigger no longer overwrites it)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cd02'
  AND sla_due_at BETWEEN now() + interval '1439 minutes' AND now() + interval '1441 minutes'), 1,
  'CMP1: SLA due still comes from the category (Furniture 24h)');
-- The student cannot edit what they raised.
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET title='Edited title' WHERE id='11111111-1111-1111-1111-11111111cd02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a student cannot edit their own complaint title');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET description='Edited description' WHERE id='11111111-1111-1111-1111-11111111cd02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a student cannot edit their own complaint description');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET priority='URGENT' WHERE id='11111111-1111-1111-1111-11111111cd02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a student cannot raise the priority');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET is_anonymous=true WHERE id='11111111-1111-1111-1111-11111111cd02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a student cannot change anonymity after raising');
RESET ROLE;
ROLLBACK;

-- ---------- staff: no content edits, status / assignment / resolution still work ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET title='Admin rename' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a hostel admin cannot edit the title');
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.complaints SET priority='LOW' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  '42501', 'CMP1: a hostel admin cannot change the priority (42501)');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET category_id=(SELECT id FROM public.complaint_categories
    WHERE property_id='11111111-1111-1111-1111-11111111a001' AND name='Security') WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a hostel admin cannot recategorise');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET room_id='11111111-1111-1111-1111-11111111c002' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a hostel admin cannot move the complaint to another room');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET student_id='11111111-1111-1111-1111-111111110002' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a hostel admin cannot change the student');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET created_at=now() - interval '30 days' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a hostel admin cannot backdate the raised time');
-- Allowed: assignment, status move, resolution, soft delete.
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET assigned_to='00000000-0000-0000-0000-000000000011',
  assigned_at=now(), status='ASSIGNED' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$), 1,
  'CMP1: a hostel admin can still assign a warden');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET status='RESOLVED', resolution_summary='Fan regulator replaced'
  WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$), 1, 'CMP1: a hostel admin can still resolve');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET deleted_at=now(), deleted_by='00000000-0000-0000-0000-000000000010'
  WHERE id='11111111-1111-1111-1111-11111111ca02'$sql$), 1, 'CMP1: a hostel admin can still soft-delete');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A (block A, complaints on)
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET priority='URGENT' WHERE id='11111111-1111-1111-1111-11111111ca02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a warden cannot change the priority');
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET description='Warden rewrite' WHERE id='11111111-1111-1111-1111-11111111ca02'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a warden cannot edit the description');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET status='RESOLVED', resolution_summary='Washer replaced'
  WHERE id='11111111-1111-1111-1111-11111111ca02'$sql$), 1, 'CMP1: a warden can still resolve in their block');
ROLLBACK;

-- Student 03 may still rate their resolved complaint; the parent may not edit what they raised.
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET rating=4, rating_comment='Quick fix'
  WHERE id='11111111-1111-1111-1111-11111111ca05'$sql$), 1, 'CMP1: the student can still rate a resolved complaint');
RESET ROLE;
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, student_id, category_id, complaint_number,
                               title, description, status, sla_due_at, created_by)
VALUES ('11111111-1111-1111-1111-11111111cd03', '11111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-11111111a001', '11111111-1111-1111-1111-11111111b001',
        '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' ORDER BY display_order LIMIT 1),
        'C-CMP1-0003', 'Parent raised', 'Raised by the parent', 'OPEN', now() + interval '1 day',
        '00000000-0000-0000-0000-000000000040');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000040'); -- parent_01 (creator)
SELECT pg_temp.assert_sqlstate($sql$UPDATE public.complaints SET title='Parent edit' WHERE id='11111111-1111-1111-1111-11111111cd03'$sql$,
  '42501', 'CMP1: a parent cannot edit the complaint they raised');
ROLLBACK;

-- ---------- service_role and SECURITY DEFINER RPCs are bound too ----------
BEGIN;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET title='Edge rename' WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: service_role (Edge Functions) cannot edit content');
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET sla_breached_at=now()
  WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$), 1, 'CMP1: service_role can still mark an SLA breach');
ROLLBACK;

BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01', '{"title":"Renamed by RPC"}')$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: fn_admin_update_complaint refuses a title change');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01', '{"priority":"URGENT"}')$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: fn_admin_update_complaint refuses a priority change');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01',
    jsonb_build_object('sla_due_at', to_char((now() + interval '5 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: fn_admin_update_complaint refuses an SLA due change');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01', '{"student_id":"11111111-1111-1111-1111-111111110002"}')$sql$,
  'COMPLAINT_PATCH_INVALID', 'CMP1: unknown keys are still invalid');
DO $$
DECLARE r jsonb;
BEGIN
  -- The stored title / priority repeated alongside an assignment: accepted, only the assignment changes.
  r := public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01',
         jsonb_build_object('title', (SELECT title FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111ca01'),
                            'priority', (SELECT priority FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111ca01'),
                            'assigned_to', '00000000-0000-0000-0000-000000000011'));
  PERFORM pg_temp.assert_eq((r->>'status' = 'ASSIGNED')::int, 1, 'CMP1: RPC assignment moves an open complaint to Assigned');
  PERFORM pg_temp.assert_eq((r->'changed' = '["assigned_to","status"]'::jsonb)::int, 1,
    'CMP1: unchanged content keys are ignored, not reported');
END $$;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B
SELECT pg_temp.assert_hint($sql$SELECT public.fn_admin_update_complaint('11111111-1111-1111-1111-11111111ca01', '{"title":"x"}')$sql$,
  'COMPLAINT_FORBIDDEN', 'CMP1: the access check still comes before the content check');
ROLLBACK;

-- ---------- exemptions: no JWT, and FK ON DELETE SET NULL of a deleted room ----------
BEGIN;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true);
SELECT pg_temp.assert_eq(pg_temp.affected($sql$UPDATE public.complaints SET title='Fixed by a migration'
  WHERE id='11111111-1111-1111-1111-11111111ca01'$sql$), 1, 'CMP1: a session without a JWT (migration / console) may correct content');
ROLLBACK;

BEGIN;
RESET ROLE;
INSERT INTO public.rooms (id, tenant_id, property_id, block_id, floor_id, room_number, room_type, capacity, base_rent_paise)
VALUES ('11111111-1111-1111-1111-11111111c0f1', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        '11111111-1111-1111-1111-11111111b001', '11111111-1111-1111-1111-11111111f001', 'CMP-1', 'SINGLE', 1, 500000);
INSERT INTO public.complaints (id, tenant_id, property_id, block_id, room_id, student_id, category_id, complaint_number,
                               title, description, status, sla_due_at)
VALUES ('11111111-1111-1111-1111-11111111cd04', '11111111-1111-1111-1111-111111111111',
        '11111111-1111-1111-1111-11111111a001', '11111111-1111-1111-1111-11111111b001',
        '11111111-1111-1111-1111-11111111c0f1', '11111111-1111-1111-1111-111111110001',
        (SELECT id FROM public.complaint_categories WHERE property_id='11111111-1111-1111-1111-11111111a001' ORDER BY display_order LIMIT 1),
        'C-CMP1-0004', 'Room going away', 'Complaint on a scratch room', 'OPEN', now() + interval '1 day');
SELECT pg_temp.assume_service(); -- a JWT is present: only the FK action exemption can let this through
DELETE FROM public.rooms WHERE id='11111111-1111-1111-1111-11111111c0f1';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.complaints WHERE id='11111111-1111-1111-1111-11111111cd04' AND room_id IS NULL), 1,
  'CMP1: deleting a room still nulls complaints.room_id (FK ON DELETE SET NULL)');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_hint($sql$UPDATE public.complaints SET block_id=NULL WHERE id='11111111-1111-1111-1111-11111111cd04'$sql$,
  'COMPLAINT_IMMUTABLE', 'CMP1: a direct null of an existing block is still refused');
RESET ROLE;
ROLLBACK;

-- =============================================================================
-- BED1: fn_allocate_student_bed (migration 20261209090200_reallocate_bed.sql)
-- Scratch suite in the style of supabase/tests/rls_tests.sql (BEGIN .. ROLLBACK per block).
-- Prereqs: every migration up to 20261209090200 applied, then supabase/seed.sql.
--   psql -v ON_ERROR_STOP=1 -f tests_bed.sql
--
-- Seed handles:
--   tenant A 11111111-...-111111111111, property A1 ...a001 (blocks A ...b001 / B ...b002), A2 ...a002
--   admin_A ..010, warden_A (A1, Block A) ..011, warden_B (A1, Block B) ..012, accountant_A ..013,
--   admin_B (tenant B) ..100
--   Student 01 ...110001 ACTIVE (allocation a1 on bed e001), Student 08 ...110008 MOVED_OUT (A1, CLOSED
--   allocation c1 on bed e007 -> e007 VACANT, Block A room A-201), Student 14 ...11000e MOVED_OUT (A2),
--   Student 15 ...11000f APPLICANT (A2)
--   fee plans fa01 (A1), fa02 (A2); tenant B bed 22222222-...-22222222e002 (vacant)
-- =============================================================================


-- ---------- helpers (same bodies as rls_tests.sql) ---------------------------
CREATE OR REPLACE FUNCTION pg_temp.assume(_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role','authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assume_anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','anon',true);
  PERFORM set_config('request.jwt.claims', json_build_object('role','anon')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_eq(_actual bigint, _expected bigint, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected %, got %', _label, _expected, _actual;
  ELSE
    RAISE NOTICE 'OK  [%] = %', _label, _actual;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_sqlstate(_sql text, _state text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = _state THEN
      RAISE NOTICE 'OK  [%] rejected with %', _label, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected SQLSTATE %, got % (%)', _label, _state, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected SQLSTATE %, statement succeeded', _label, _state;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_hint(_sql text, _hint text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint = _hint THEN
      RAISE NOTICE 'OK  [%] rejected with % (%)', _label, v_hint, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, got % / % (%)', _label, _hint, v_hint, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, statement succeeded', _label, _hint;
END $$;

-- Shorthand: allocate with fixed money terms (rent 6,000.00, deposit 15,000.00, billing day 1, 30-day notice).
-- SECURITY INVOKER, so the RPC sees the role / JWT set by pg_temp.assume.
CREATE OR REPLACE FUNCTION pg_temp.bed1(_student uuid, _bed uuid, _plan uuid, _req uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.fn_allocate_student_bed(_student, _bed, _plan, current_date, 600000, 1500000, 1, 30, NULL, NULL, _req);
$$;

-- ---------- capability + grants ----------------------------------------------
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.backend_capabilities WHERE key = 'BED1'), 1,
  'BED1: capability row present');
SELECT pg_temp.assert_eq((SELECT count(*) FROM information_schema.routine_privileges
  WHERE routine_schema = 'public' AND routine_name = 'fn_allocate_student_bed' AND grantee IN ('PUBLIC', 'anon')), 0,
  'BED1: no EXECUTE for PUBLIC / anon');
SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_sqlstate($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  '42501', 'BED1: anon cannot call the RPC');
ROLLBACK;

-- ---------- happy path: Hostel Admin re-allocates a moved-out student ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
DO $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.bed1('11111111-1111-1111-1111-111111110008', '11111111-1111-1111-1111-11111111e007',
                    '11111111-1111-1111-1111-11111111fa01', '11111111-1111-1111-1111-1111111bed01');
  PERFORM pg_temp.assert_eq((r->>'replayed' = 'false')::int, 1, 'BED1: first call is not a replay');
  PERFORM pg_temp.assert_eq((r->>'reallocated' = 'true')::int, 1, 'BED1: a moved-out student is a re-allocation');
  PERFORM pg_temp.assert_eq((r->>'student_status' = 'VERIFIED')::int, 1, 'BED1: result reports VERIFIED');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations a JOIN public.agreements g ON g.id = a.agreement_id
  WHERE a.student_id = '11111111-1111-1111-1111-111111110008' AND a.bed_id = '11111111-1111-1111-1111-11111111e007'
    AND a.status = 'PENDING_AGREEMENT' AND a.deleted_at IS NULL
    AND a.rent_snapshot_paise = 600000 AND a.deposit_snapshot_paise = 1500000
    AND a.fee_plan_id = '11111111-1111-1111-1111-11111111fa01'
    AND a.created_by = '00000000-0000-0000-0000-000000000010'
    AND a.client_request_id = '11111111-1111-1111-1111-1111111bed01'
    AND g.status = 'SENT' AND g.allocation_id = a.id AND g.signature_method = 'CLICK_CONSENT'), 1,
  'BED1: PENDING_AGREEMENT allocation with a linked SENT agreement');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.beds WHERE id = '11111111-1111-1111-1111-11111111e007' AND status = 'OCCUPIED'), 1,
  'BED1: the bed is OCCUPIED (fn_flip_bed_status)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id = '11111111-1111-1111-1111-111111110008'
  AND status = 'VERIFIED' AND moved_out_at IS NULL), 1, 'BED1: MOVED_OUT -> VERIFIED, moved_out_at cleared');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id = '11111111-1111-1111-1111-1111111100c1' AND status = 'CLOSED'), 1,
  'BED1: the previous stay is untouched');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'BED_REALLOCATED' AND entity_type = 'allocations'
  AND actor_user_id = '00000000-0000-0000-0000-000000000010'
  AND before_data->>'student_status' = 'MOVED_OUT' AND after_data->>'student_status' = 'VERIFIED'
  AND after_data->>'client_request_id' = '11111111-1111-1111-1111-1111111bed01'), 1, 'BED1: one audit row');

-- Idempotent replay: same user, same key, same student -> the original, nothing new written.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
DO $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.bed1('11111111-1111-1111-1111-111111110008', '11111111-1111-1111-1111-11111111e007',
                    '11111111-1111-1111-1111-11111111fa01', '11111111-1111-1111-1111-1111111bed01');
  PERFORM pg_temp.assert_eq((r->>'replayed' = 'true')::int, 1, 'BED1: retry with the same key is a replay');
  PERFORM pg_temp.assert_eq(((r->>'allocation_id')::uuid = (SELECT id FROM public.allocations
    WHERE client_request_id = '11111111-1111-1111-1111-1111111bed01'))::int, 1, 'BED1: replay returns the original allocation');
END $$;
-- Same key for another student -> IDEMPOTENCY_KEY_REUSED.
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-11111111000e',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa02', '11111111-1111-1111-1111-1111111bed01')$sql$,
  'IDEMPOTENCY_KEY_REUSED', 'BED1: a key reused for another student is refused');
-- Same key, same student, but a changed request (another bed / another rent) -> refused, never
-- reported as the original allocation.
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa01', '11111111-1111-1111-1111-1111111bed01')$sql$,
  'IDEMPOTENCY_KEY_REUSED', 'BED1: a key retried with another bed is refused');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_allocate_student_bed('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01', current_date, 650000, 1500000, 1, 30,
  NULL, NULL, '11111111-1111-1111-1111-1111111bed01')$sql$,
  'IDEMPOTENCY_KEY_REUSED', 'BED1: a key retried with another rent is refused');
-- A second allocation for the same student (new key) -> STUDENT_HAS_OPEN_ALLOCATION.
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01', '11111111-1111-1111-1111-1111111bed02')$sql$,
  'STUDENT_HAS_OPEN_ALLOCATION', 'BED1: no second open allocation for the same student');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE student_id = '11111111-1111-1111-1111-111111110008'
  AND deleted_at IS NULL AND status IN ('PENDING_AGREEMENT','PENDING_PAYMENT','ACTIVE','NOTICE_GIVEN','MOVE_OUT_INSPECTION')), 1,
  'BED1: still exactly one open allocation');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action IN ('BED_REALLOCATED', 'BED_ALLOCATED')
  AND after_data->>'student_id' = '11111111-1111-1111-1111-111111110008'), 1, 'BED1: the replay wrote no second audit row');
ROLLBACK;

-- ---------- first allocation of an applicant: BED_ALLOCATED, status unchanged ----------
BEGIN;
INSERT INTO public.students (id, tenant_id, property_id, admission_number, full_name, gender, phone, status)
VALUES ('11111111-1111-1111-1111-11111111bed5', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001',
        'ADM-BED1', 'Bed One Applicant', 'MALE', '+911000009901', 'APPLICANT');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
DO $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.bed1('11111111-1111-1111-1111-11111111bed5', '11111111-1111-1111-1111-11111111e007',
                    '11111111-1111-1111-1111-11111111fa01');
  PERFORM pg_temp.assert_eq((r->>'reallocated' = 'false')::int, 1, 'BED1: an applicant''s first bed is not a re-allocation');
  PERFORM pg_temp.assert_eq((r->>'student_status' = 'APPLICANT')::int, 1, 'BED1: an applicant stays APPLICANT until activation');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs WHERE action = 'BED_ALLOCATED'
  AND after_data->>'student_id' = '11111111-1111-1111-1111-11111111bed5'), 1, 'BED1: BED_ALLOCATED audit row');
ROLLBACK;

-- ---------- cross-tenant denied ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- admin_B (tenant B)
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: another tenant''s admin cannot allocate tenant A''s student');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '22222222-2222-2222-2222-22222222e002', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: nor onto their own bed');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-1111111dead0',
  '22222222-2222-2222-2222-22222222e002', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: an unknown student id gets the same answer (no oracle)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A, tenant B bed
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '22222222-2222-2222-2222-22222222e002', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'BED_NOT_FOUND', 'BED1: a bed of another tenant is not found');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id = '11111111-1111-1111-1111-111111110008' AND status = 'MOVED_OUT'), 1,
  'BED1: refused calls change nothing');
ROLLBACK;

-- ---------- wrong property denied ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'BED_PROPERTY_MISMATCH', 'BED1: an A1 student cannot take an A2 bed');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa02')$sql$,
  'FEE_PLAN_INVALID', 'BED1: a fee plan of another property is refused');
RESET ROLE;
-- Warden A (property A1) holding allocations_create still cannot allocate an A2 student.
UPDATE public.role_assignments SET permissions = '{"allocations_create": true}'::jsonb
 WHERE user_id = '00000000-0000-0000-0000-000000000011' AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-11111111000e',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa02')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: a warden of A1 cannot allocate in A2');
ROLLBACK;

-- ---------- warden without allocations_create denied; accountant denied ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- warden_A, PRM1 default: allocations_create off
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: a warden without allocations_create is refused');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- accountant_A
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: an accountant is refused');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: a student is refused');
ROLLBACK;

-- ---------- warden with allocations_create: own block allowed, other block denied ----------
BEGIN;
UPDATE public.role_assignments SET permissions = '{"allocations_create": true}'::jsonb
 WHERE user_id IN ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000012') AND role = 'WARDEN';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- warden_B (Block B); e007 is in Block A
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'ALLOCATION_FORBIDDEN', 'BED1: a Block B warden cannot fill a Block A bed');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- warden_A (Block A)
DO $$
DECLARE r jsonb;
BEGIN
  r := pg_temp.bed1('11111111-1111-1111-1111-111111110008', '11111111-1111-1111-1111-11111111e007',
                    '11111111-1111-1111-1111-11111111fa01');
  PERFORM pg_temp.assert_eq((r->>'student_status' = 'VERIFIED')::int, 1, 'BED1: a Block A warden with allocations_create re-allocates');
END $$;
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE student_id = '11111111-1111-1111-1111-111111110008'
  AND status = 'PENDING_AGREEMENT' AND created_by = '00000000-0000-0000-0000-000000000011'), 1, 'BED1: warden allocation written');
ROLLBACK;

-- ---------- occupied / maintenance bed refused ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e001', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'BED_NOT_VACANT', 'BED1: an occupied bed is refused');
UPDATE public.beds SET status = 'MAINTENANCE', notes = 'Leaking tap', maintenance_until = now() + interval '2 days'
 WHERE id = '11111111-1111-1111-1111-11111111e007';
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'BED_NOT_VACANT', 'BED1: a bed under maintenance is refused');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.students WHERE id = '11111111-1111-1111-1111-111111110008' AND status = 'MOVED_OUT'), 1,
  'BED1: a refused allocation leaves the student MOVED_OUT');
ROLLBACK;

-- ---------- student with an active allocation refused; ineligible students refused ----------
BEGIN;
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- admin_A
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110001',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'STUDENT_HAS_OPEN_ALLOCATION', 'BED1: a student with an ACTIVE allocation must use Change bed');
RESET ROLE;
UPDATE public.students SET status = 'REJECTED' WHERE id = '11111111-1111-1111-1111-11111111000f';
UPDATE public.students SET deleted_at = now() WHERE id = '11111111-1111-1111-1111-111111110008';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-11111111000f',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa02')$sql$,
  'STUDENT_NOT_ELIGIBLE', 'BED1: a REJECTED student is refused');
SELECT pg_temp.assert_hint($sql$SELECT pg_temp.bed1('11111111-1111-1111-1111-111111110008',
  '11111111-1111-1111-1111-11111111e007', '11111111-1111-1111-1111-11111111fa01')$sql$,
  'STUDENT_NOT_ELIGIBLE', 'BED1: an archived student is refused');
-- Input validation.
SELECT pg_temp.assert_hint($sql$SELECT public.fn_allocate_student_bed('11111111-1111-1111-1111-11111111000e',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa02', current_date, -1, 0)$sql$,
  'ALLOCATION_INPUT_INVALID', 'BED1: negative rent is refused');
SELECT pg_temp.assert_hint($sql$SELECT public.fn_allocate_student_bed('11111111-1111-1111-1111-11111111000e',
  '11111111-1111-1111-1111-11111111e101', '11111111-1111-1111-1111-11111111fa02', current_date, 100, 0, 31)$sql$,
  'ALLOCATION_INPUT_INVALID', 'BED1: billing day outside 1..28 is refused');
ROLLBACK;

SELECT '=== BED1 TESTS COMPLETED ===' AS status;

-- =============================================================================
-- GPM1 gate pass manual code - assertion suite (rls_tests.sql style).
--   supabase/migrations/20261209090300_gate_pass_manual_code.sql
--
-- Prereqs: every migration applied, then \i supabase/seed.sql
-- Run:     psql -v ON_ERROR_STOP=1 -f tests_gatecode.sql
--
-- Seed handles: pass da01 = Student 01 (..020) PENDING_WARDEN, da03 = Student 03 (..022) APPROVED,
-- da05 = Student 01 PENDING_PARENT; all property A1 / block A (b001). Warden ..011 = A1 block A,
-- ..012 = A1 block B. Admin A ..010 (tenant A), Admin B ..100 (tenant B). Accountant A ..013.
-- Student 09 (..110009) lives in property A2; Student B01 (2222..0001) in tenant B.
--
-- NOTE on the rate limit: fn_scan_gate_pass_by_code RETURNS (does not raise) on a wrong code so that
-- its rate_limits increment commits in production. Inside one test transaction the increments are
-- simply visible to the later statements. The window is a fixed 15-minute bucket, so a run that
-- straddles a window boundary can see the counter reset mid-block (re-run if that happens).
-- =============================================================================


-- ---------- helpers (same as rls_tests.sql) ----------------------------------
CREATE OR REPLACE FUNCTION pg_temp.assume(_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','authenticated',true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role','authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assume_anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role','anon',true);
  PERFORM set_config('request.jwt.claims', json_build_object('role','anon')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_eq(_actual bigint, _expected bigint, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected %, got %', _label, _expected, _actual;
  ELSE
    RAISE NOTICE 'OK  [%] = %', _label, _actual;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_text(_actual text, _expected text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected %, got %', _label, _expected, _actual;
  ELSE
    RAISE NOTICE 'OK  [%] = %', _label, _actual;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_throws(_sql text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'OK  [%] correctly rejected: %', _label, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected error, statement succeeded', _label;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_hint(_sql text, _hint text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint = _hint THEN
      RAISE NOTICE 'OK  [%] rejected with % (%)', _label, v_hint, SQLSTATE;
      RETURN;
    END IF;
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, got % / % (%)', _label, _hint, v_hint, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: expected hint %, statement succeeded', _label, _hint;
END $$;

-- Same keyed hash the migration stores (HMAC-SHA256 with the server-only key).
CREATE OR REPLACE FUNCTION pg_temp.code_hash(_pass uuid, _code text) RETURNS text
LANGUAGE sql AS $$
  SELECT private.gate_pass_manual_code_hash(_pass, _code)
$$;

-- Superuser: give a pass a QR token + manual code in one update (the trigger keeps the code).
CREATE OR REPLACE FUNCTION pg_temp.issue_test_code(_pass uuid, _code text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.gate_passes
     SET qr_token_hash = encode(extensions.digest('gpm1-test-token-' || _code, 'sha256'), 'hex'),
         manual_code_hash = pg_temp.code_hash(_pass, _code),
         qr_expires_at = now() + interval '1 day'
   WHERE id = _pass;
END $$;

-- Error code of a by-code scan that RETURNED a miss (NULL on success).
CREATE OR REPLACE FUNCTION pg_temp.code_scan_error(_number text, _code text, _dir text, _key text) RETURNS text
LANGUAGE sql AS $$
  SELECT public.fn_scan_gate_pass_by_code(_number, _code, _dir, _key) ->> 'error_code'
$$;

-- =============================================================================
-- 1. Happy path: OUT then IN with the code (normalisation), replay, method MANUAL, no failure counted
-- =============================================================================
BEGIN;
SELECT pg_temp.issue_test_code('11111111-1111-1111-1111-11111111da03', 'ABCD0123');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A1 block A
-- lower-case pass number with spaces, code with dash, lower case and O for 0 / l for 1
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('  gp-seed-0003 ', 'abcd-Ol23', 'OUT', 'gpm1-key-0001') AS r) x
    WHERE r->>'status' = 'ACTIVE' AND r->>'direction' = 'OUT' AND (r->>'replayed')::boolean = false
      AND r->>'gate_pass_id' = '11111111-1111-1111-1111-11111111da03' AND r->>'error_code' IS NULL),
  1, 'GPM1: warden checks the student OUT by pass number + code (case / dash / O-0 / L-1 normalised)');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0001') AS r) x
    WHERE (r->>'replayed')::boolean = true),
  1, 'GPM1: same idempotency key replays the OUT');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0002')$sql$,
  'GATE_PASS_ALREADY_OUT', 'GPM1: second OUT with a new key is refused by the shared scan path');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'IN', 'gpm1-key-0003') AS r) x
    WHERE r->>'status' = 'COMPLETED' AND r->>'direction' = 'IN'),
  1, 'GPM1: the same code checks the student back IN (code survives the OUT)');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id = '11111111-1111-1111-1111-11111111da03' AND method = 'MANUAL'
    AND recorded_by = '00000000-0000-0000-0000-000000000011'
    AND idempotency_key IN ('mscan:gpm1-key-0001', 'mscan:gpm1-key-0003')), 2,
  'GPM1: one MANUAL event per direction, keyed mscan:<key>');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.rate_limits
  WHERE bucket_key = 'gate-manual-fail:00000000-0000-0000-0000-000000000011'), 0,
  'GPM1: successful manual scans are not counted as failures');
-- COMPLETED is not scannable any more: the right code is refused by the status rules.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0004')$sql$,
  'GATE_PASS_NOT_APPROVED', 'GPM1: OUT on a COMPLETED pass is refused');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'IN', 'gpm1-key-0005')$sql$,
  'GATE_PASS_NOT_ACTIVE', 'GPM1: IN on a COMPLETED pass is refused');
ROLLBACK;

-- =============================================================================
-- 2. Wrong code / unknown pass / malformed input: one generic answer, nothing recorded
-- =============================================================================
BEGIN;
SELECT pg_temp.issue_test_code('11111111-1111-1111-1111-11111111da03', 'ABCD0123');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD0124', 'OUT', 'gpm1-key-0101'),
  'GATE_PASS_CODE_INVALID', 'GPM1: wrong code refused');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-9999', 'ABCD0123', 'OUT', 'gpm1-key-0102'),
  'GATE_PASS_CODE_INVALID', 'GPM1: unknown pass number gets the same answer');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCDU123', 'OUT', 'gpm1-key-0103'),
  'GATE_PASS_CODE_INVALID', 'GPM1: non-Crockford character (U) refused');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD012', 'OUT', 'gpm1-key-0104'),
  'GATE_PASS_CODE_INVALID', 'GPM1: 7-character code refused');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('', 'ABCD0123', 'OUT', 'gpm1-key-0105'),
  'GATE_PASS_CODE_INVALID', 'GPM1: empty pass number refused');
-- A pass with a QR but no manual code issued (pre-GPM1 issue) never verifies by code.
RESET ROLE;
UPDATE public.gate_passes SET status = 'APPROVED', warden_approved_by = '00000000-0000-0000-0000-000000000011',
       warden_approved_at = now(), qr_token_hash = repeat('c', 64), qr_expires_at = now() + interval '1 day'
 WHERE id = '11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0001', '00000000', 'OUT', 'gpm1-key-0106'),
  'GATE_PASS_CODE_INVALID', 'GPM1: pass without a manual code refused');
-- Request-shape errors raise (and are not counted).
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'SIDEWAYS', 'gpm1-key-0107')$sql$,
  'GATE_DIRECTION_INVALID', 'GPM1: bad direction raises');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'short')$sql$,
  'IDEMPOTENCY_KEY_INVALID', 'GPM1: short idempotency key raises');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id IN ('11111111-1111-1111-1111-11111111da03', '11111111-1111-1111-1111-11111111da01')), 0,
  'GPM1: refused attempts recorded no gate event');
SELECT pg_temp.assert_eq((SELECT coalesce(sum(counter), 0) FROM public.rate_limits
  WHERE bucket_key = 'gate-manual-fail:00000000-0000-0000-0000-000000000011'), 6,
  'GPM1: each of the 6 misses counted once; shape errors not counted');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id = '11111111-1111-1111-1111-11111111da03' AND status = 'APPROVED'), 1,
  'GPM1: the pass did not move');
ROLLBACK;

-- =============================================================================
-- 3. Scope: same pass number in another property / tenant; other block; accountant; student; anon
-- =============================================================================
BEGIN;
SELECT pg_temp.issue_test_code('11111111-1111-1111-1111-11111111da03', 'ABCD0123');
-- Same pass number in property A2 (no blocks) and in tenant B, each with its own code.
INSERT INTO public.gate_passes (id, tenant_id, property_id, block_id, student_id, pass_number, reason, destination,
                                out_at, expected_in_at, status, requires_parent_approval, created_by)
VALUES
  ('11111111-1111-1111-1111-11111111da92', '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a002',
   NULL, '11111111-1111-1111-1111-111111110009', 'GP-SEED-0003', 'Market', 'Market',
   now() - interval '1 hour', now() + interval '4 hours', 'APPROVED', false, '00000000-0000-0000-0000-000000000028'),
  ('22222222-2222-2222-2222-22222222da91', '22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-22222222a001',
   NULL, '22222222-2222-2222-2222-222222220001', 'GP-SEED-0003', 'Market', 'Market',
   now() - interval '1 hour', now() + interval '4 hours', 'APPROVED', false, '00000000-0000-0000-0000-000000000101');
SELECT pg_temp.issue_test_code('11111111-1111-1111-1111-11111111da92', 'A2A20000');
SELECT pg_temp.issue_test_code('22222222-2222-2222-2222-22222222da91', 'BBBB0000');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden A1 block A
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'A2A20000', 'OUT', 'gpm1-key-0201'),
  'GATE_PASS_CODE_INVALID', 'GPM1: code of the same pass number in another property is refused');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'BBBB0000', 'OUT', 'gpm1-key-0202'),
  'GATE_PASS_CODE_INVALID', 'GPM1: code of the same pass number in another tenant is refused');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012'); -- Warden A1 block B
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0203'),
  'GATE_PASS_CODE_INVALID', 'GPM1: warden of another block gets the generic answer (no GATE_FORBIDDEN oracle)');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant A (no gate permissions)
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0204'),
  'GATE_PASS_CODE_INVALID', 'GPM1: accountant cannot scan by code');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000100'); -- Admin B
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0205'),
  'GATE_PASS_CODE_INVALID', 'GPM1: cross-tenant admin cannot use a tenant A code');
-- Positive control: the tenant B admin resolves the tenant B pass with the same number.
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'BBBB-0000', 'OUT', 'gpm1-key-0206') AS r) x
    WHERE r->>'gate_pass_id' = '22222222-2222-2222-2222-22222222da91' AND r->>'status' = 'ACTIVE'),
  1, 'GPM1: tenant B admin checks out the tenant B pass that shares the number');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010'); -- Admin A (tenant-wide)
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'A2A20000', 'OUT', 'gpm1-key-0207') AS r) x
    WHERE r->>'gate_pass_id' = '11111111-1111-1111-1111-11111111da92'),
  1, 'GPM1: with two in-scope passes sharing the number, the code picks the right one');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000022'); -- Student 03 (owner of da03)
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0208'),
  'GATE_PASS_CODE_INVALID', 'GPM1: a student cannot check themselves out with their own code');
SELECT pg_temp.assert_throws(
  $sql$SELECT private.gate_pass_scan_apply('00000000-0000-0000-0000-000000000011','11111111-1111-1111-1111-11111111da03',NULL,'OUT','gpm1-key-0209',NULL,'MANUAL')$sql$,
  'GPM1: a client cannot call the shared scan implementation directly');

SELECT pg_temp.assert_throws(
  $sql$SELECT hmac_key FROM private.gate_pass_code_keys$sql$,
  'GPM1: a client cannot read the manual-code HMAC key');

SELECT pg_temp.assume_anon();
SELECT pg_temp.assert_throws(
  $sql$SELECT private.gate_pass_manual_code_hash('11111111-1111-1111-1111-11111111da03', 'ABCD0123')$sql$,
  'GPM1: anon has no EXECUTE on the manual-code hash function');
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-key-0210')$sql$,
  'GPM1: anon has no EXECUTE on fn_scan_gate_pass_by_code');
SELECT pg_temp.assert_throws(
  $sql$SELECT public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da03', repeat('a', 64))$sql$,
  'GPM1: anon has no EXECUTE on fn_issue_gate_pass_codes');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id = '11111111-1111-1111-1111-11111111da03'), 0,
  'GPM1: denied callers recorded nothing on da03');
ROLLBACK;

-- =============================================================================
-- 4. Rate limit: 10 misses per 15 minutes per caller, then every attempt is refused
-- =============================================================================
BEGIN;
SELECT pg_temp.issue_test_code('11111111-1111-1111-1111-11111111da03', 'ABCD0123');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM generate_series(1, 10) AS g
    WHERE pg_temp.code_scan_error('GP-SEED-0003', 'ZZZZ' || lpad(g::text, 4, '0'), 'OUT', 'gpm1-rl-' || lpad(g::text, 4, '0'))
          = 'GATE_PASS_CODE_INVALID'),
  10, 'GPM1: ten wrong codes each get the generic answer');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ZZZZ0011', 'OUT', 'gpm1-rl-0011')$sql$,
  'GATE_MANUAL_RATE_LIMITED', 'GPM1: the 11th attempt is rate limited');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-rl-0012')$sql$,
  'GATE_MANUAL_RATE_LIMITED', 'GPM1: even the right code is refused while limited');
-- Per caller: another warden is unaffected (block A pass, so use Admin A).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000010');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0003', 'ABCD0123', 'OUT', 'gpm1-rl-0013') AS r) x
    WHERE r->>'status' = 'ACTIVE'),
  1, 'GPM1: the limit is per caller (Admin A still scans)');
-- The QR path is not affected by manual-code failures.
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id = '11111111-1111-1111-1111-11111111da03' AND recorded_by = '00000000-0000-0000-0000-000000000011'), 0,
  'GPM1: the limited warden recorded nothing');
ROLLBACK;

-- =============================================================================
-- 5. Issue + rotation: fn_issue_gate_pass_codes as the student; reissue and token-only rotation
--    invalidate the old code; non-scannable statuses get no code
-- =============================================================================
BEGIN;
UPDATE public.gate_passes SET status = 'APPROVED', warden_approved_by = '00000000-0000-0000-0000-000000000011',
       warden_approved_at = now(), qr_expires_at = now() + interval '1 day'
 WHERE id = '11111111-1111-1111-1111-11111111da01';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020'); -- Student 01 (owner of da01 / da05)
SELECT set_config('gpm1.code1',
  public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da01', repeat('d', 64)) ->> 'manual_code', true);
SELECT pg_temp.assert_eq(
  (SELECT count(*) WHERE current_setting('gpm1.code1') ~ '^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  1, 'GPM1: the student gets a XXXX-XXXX Crockford code');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da05', repeat('d', 64))$sql$,
  'GATE_PASS_NOT_SCANNABLE', 'GPM1: no code for a PENDING pass');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da01', 'not-a-hash')$sql$,
  'GATE_QR_HASH_INVALID', 'GPM1: malformed QR hash refused');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000021'); -- Student 02 (not the owner)
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da01', repeat('e', 64))$sql$,
  'GATE_PASS_NOT_FOUND', 'GPM1: another student cannot issue codes for the pass');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id = '11111111-1111-1111-1111-11111111da01' AND qr_token_hash = repeat('d', 64)
    AND manual_code_hash = pg_temp.code_hash(id, replace(current_setting('gpm1.code1'), '-', ''))), 1,
  'GPM1: both hashes stored together; only the hash of the code is kept');

-- The issued code works for the warden ...
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass_by_code('GP-SEED-0001', current_setting('gpm1.code1'), 'OUT', 'gpm1-iss-0001') AS r) x
    WHERE r->>'status' = 'ACTIVE'),
  1, 'GPM1: the code issued to the student checks the pass OUT');
-- ... until it is re-issued (ACTIVE passes can re-issue: the QR is needed to come back IN).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT set_config('gpm1.code2',
  public.fn_issue_gate_pass_codes('11111111-1111-1111-1111-11111111da01', repeat('f', 64)) ->> 'manual_code', true);
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_text(
  CASE WHEN current_setting('gpm1.code1') = current_setting('gpm1.code2') THEN 'GATE_PASS_CODE_INVALID' -- 1 in 2^40
       ELSE pg_temp.code_scan_error('GP-SEED-0001', current_setting('gpm1.code1'), 'IN', 'gpm1-iss-0002') END,
  'GATE_PASS_CODE_INVALID', 'GPM1: re-issuing rotates the code; the old one is refused');
-- A token-only update (pre-GPM1 web / mobile client) clears the code entirely.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
UPDATE public.gate_passes SET qr_token_hash = repeat('9', 64) WHERE id = '11111111-1111-1111-1111-11111111da01';
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_passes
  WHERE id = '11111111-1111-1111-1111-11111111da01' AND manual_code_hash IS NULL AND qr_token_hash = repeat('9', 64)), 1,
  'GPM1: a token-only rotation clears manual_code_hash (trigger)');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_text(pg_temp.code_scan_error('GP-SEED-0001', current_setting('gpm1.code2'), 'IN', 'gpm1-iss-0003'),
  'GATE_PASS_CODE_INVALID', 'GPM1: after a token-only rotation the last code is refused too');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id = '11111111-1111-1111-1111-11111111da01'), 1,
  'GPM1: only the OUT with the valid code was recorded');
ROLLBACK;

-- =============================================================================
-- 6. QR path unchanged after the refactor (fn_scan_gate_pass wraps the shared implementation)
-- =============================================================================
BEGIN;
UPDATE public.gate_passes
   SET qr_token_hash = encode(extensions.digest('gpm1-qr-token-0003', 'sha256'), 'hex'),
       qr_expires_at = now() + interval '1 day'
 WHERE id = '11111111-1111-1111-1111-11111111da03';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','wrong-token-0003','OUT','gpm1-qr-0001')$sql$,
  'GATE_PASS_TOKEN_INVALID', 'B3 after GPM1: wrong token still refused');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM (SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','gpm1-qr-token-0003','OUT','gpm1-qr-0002') AS r) x
    WHERE r->>'status' = 'ACTIVE'),
  1, 'B3 after GPM1: QR scan still checks out');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000012');
SELECT pg_temp.assert_hint(
  $sql$SELECT public.fn_scan_gate_pass('11111111-1111-1111-1111-11111111da03','gpm1-qr-token-0003','IN','gpm1-qr-0003')$sql$,
  'GATE_FORBIDDEN', 'B3 after GPM1: warden of another block still GATE_FORBIDDEN');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.gate_events
  WHERE gate_pass_id = '11111111-1111-1111-1111-11111111da03' AND method = 'QR'), 1,
  'B3 after GPM1: QR scans are still recorded as method QR');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'gate_pass_scan_apply'
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')), 0,
  'SEC-A: private.gate_pass_scan_apply is not executable by authenticated');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'private' AND c.relname = 'gate_pass_code_keys'
    AND (has_table_privilege('authenticated', c.oid, 'SELECT')
         OR has_table_privilege('anon', c.oid, 'SELECT')
         OR has_table_privilege('service_role', c.oid, 'SELECT'))), 0,
  'GPM1: no client role has SELECT on the HMAC key table');
SELECT pg_temp.assert_eq((SELECT count(*) WHERE
    private.gate_pass_manual_code_hash('11111111-1111-1111-1111-11111111da03', 'ABCD0123')
      <> encode(extensions.digest('gpm1:11111111-1111-1111-1111-11111111da03:ABCD0123', 'sha256'), 'hex')
    AND private.gate_pass_manual_code_hash('11111111-1111-1111-1111-11111111da03', 'ABCD0123') ~ '^[0-9a-f]{64}$'
    AND private.gate_pass_manual_code_hash('11111111-1111-1111-1111-11111111da03', 'abcd0123') IS NULL), 1,
  'GPM1: stored hash is keyed (not the plain sha256), 64 hex, NULL for a malformed code');
ROLLBACK;

SELECT '=== RLS TESTS COMPLETED ===' AS status;
