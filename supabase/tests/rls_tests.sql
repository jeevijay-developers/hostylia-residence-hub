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
SELECT pg_temp.assert_eq(
  (SELECT public.is_hostel_admin(
    '00000000-0000-0000-0000-000000000013',
    '11111111-1111-1111-1111-111111111111',
    '11111111-1111-1111-1111-11111111a001')::int),
  1, 'Newly-assigned user has HOSTEL_ADMIN for the correct property');
RESET ROLE;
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
-- SECTION 13 — Per-staff custom permission override (role_assignments.permissions)
--
-- Guards can_manage_invoices()/can_manage_refunds()'s override branch added
-- in 20260813150000_role_assignment_custom_permissions.sql and made granular
-- (fee_plans/invoices/payments/refunds instead of one blanket "finance" key)
-- in 20260814070000_warden_granular_finance_permissions.sql. Warden_A_blockA
-- (uid ..011, property A1) has no baseline finance access; Accountant_A
-- (uid ..013) always does. Both permission edits happen inside the test
-- transaction and roll back, so no other section/seed state is affected.
-- =============================================================================
BEGIN;
-- Baseline: Warden cannot read Tenant A invoices without an override.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'WardenA (no override) cannot read Tenant A invoices');
ROLLBACK;

BEGIN;
-- Admin grants this Warden Invoices only — Refunds must stay off.
UPDATE public.role_assignments SET permissions = '{"invoices": true}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, invoices-enabled only
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'WardenA with permissions.invoices=true can read Tenant A invoices');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.refunds WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'WardenA with permissions.invoices=true (refunds not granted) still cannot read Tenant A refunds');
ROLLBACK;

BEGIN;
-- Admin explicitly disables invoice access for an Accountant (default role access revoked).
UPDATE public.role_assignments SET permissions = '{"invoices": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, invoices-disabled
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'AccountantA with permissions.invoices=false cannot read Tenant A invoices');
ROLLBACK;

BEGIN;
-- Sanity: with no override (default {}), Accountant keeps normal default access.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, unchanged
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'AccountantA (no override) still reads Tenant A invoices by role default');
ROLLBACK;

-- =============================================================================
-- SECTION 14 — Per-staff custom permission override, operational side
-- (role_assignments.permissions: attendance/complaints/gate_passes/gate_events/
-- visitors/notices/mess_menus/feedback), added in
-- 20260814090000_accountant_granular_operational_permissions.sql. Mirrors
-- Section 13 in the opposite direction: Accountant_A (uid ..013) has no
-- baseline operational access; Warden_A_blockA (uid ..011) always does.
-- =============================================================================
BEGIN;
-- Baseline: Accountant cannot read Tenant A attendance without an override.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'AccountantA (no override) cannot read Tenant A attendance');
ROLLBACK;

BEGIN;
-- Admin grants this Accountant Attendance only — Gate Passes must stay off.
UPDATE public.role_assignments SET permissions = '{"attendance": true}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, attendance-enabled only
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'AccountantA with permissions.attendance=true can read Tenant A attendance');
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.gate_passes WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'AccountantA with permissions.attendance=true (gate_passes not granted) still cannot read Tenant A gate passes');
ROLLBACK;

BEGIN;
-- Admin explicitly disables attendance access for a Warden (default role access revoked).
UPDATE public.role_assignments SET permissions = '{"attendance": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, attendance-disabled
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  0, 'WardenA with permissions.attendance=false cannot read Tenant A attendance');
ROLLBACK;

BEGIN;
-- Sanity: with no override (default {}), Warden keeps normal default access.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, unchanged
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.attendance WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'WardenA (no override) still reads Tenant A attendance by role default');
ROLLBACK;

-- =============================================================================
-- SECTION 15 — Fully granular per-verb permissions (View/Create/Edit/Delete),
-- pilot on Invoices + Students, added in
-- 20260814110000_granular_crud_pilot_students_invoices.sql. Proves the four
-- invoice verbs are independently gated (not just the resource as a whole),
-- and that Students' opt-in Create/Edit/Delete layer doesn't disturb the
-- pre-existing role-based Warden Create/Edit or Accountant View.
-- =============================================================================
BEGIN;
-- Grant WardenA View only on invoices — Create must stay off.
UPDATE public.role_assignments SET permissions = '{"invoices_view": true}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, invoices_view only
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'WardenA with permissions.invoices_view=true can read Tenant A invoices');
SELECT pg_temp.assert_throws(
  $sql$UPDATE public.invoices SET notes='edited by warden' WHERE id='11111111-1111-1111-1111-111111110e04'$sql$,
  'WardenA with only invoices_view=true cannot edit an invoice');
ROLLBACK;

BEGIN;
-- Sanity: AccountantA keeps full default invoice access with no override (view+edit).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, unchanged
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.invoices WHERE tenant_id='11111111-1111-1111-1111-111111111111'),
  1, 'AccountantA (no override) still reads Tenant A invoices by role default');
UPDATE public.invoices SET notes='reviewed' WHERE id='11111111-1111-1111-1111-111111110e04';
SELECT pg_temp.assert_eq(
  (SELECT count(*) FROM public.invoices WHERE id='11111111-1111-1111-1111-111111110e04' AND notes='reviewed'),
  1, 'AccountantA (no override) can still edit Tenant A invoices by role default');
ROLLBACK;

BEGIN;
-- Baseline: AccountantA cannot create a student without an override.
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A
SELECT pg_temp.assert_throws(
  $sql$INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, status)
       VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','ADM-TEST-01','Test Student','APPLICANT')$sql$,
  'AccountantA (no override) cannot create a student');
ROLLBACK;

BEGIN;
-- Admin grants AccountantA students_create — Delete must stay off.
UPDATE public.role_assignments SET permissions = '{"students_create": true}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000013';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant_A, students_create only
INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, status)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','ADM-TEST-02','Test Student 2','APPLICANT');
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.students WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND admission_number='ADM-TEST-02'),
  1, 'AccountantA with permissions.students_create=true can create a student');
SELECT pg_temp.assert_throws(
  $sql$DELETE FROM public.students WHERE admission_number='ADM-TEST-02'$sql$,
  'AccountantA with only students_create=true still cannot delete a student');
ROLLBACK;

BEGIN;
-- Sanity: WardenA keeps default Create/Edit on students with no override (unaffected by the new opt-in Delete layer).
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, unchanged
INSERT INTO public.students (tenant_id, property_id, admission_number, full_name, status)
  VALUES ('11111111-1111-1111-1111-111111111111','11111111-1111-1111-1111-11111111a001','ADM-TEST-03','Test Student 3','APPLICANT');
SELECT pg_temp.assert_ge(
  (SELECT count(*) FROM public.students WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND admission_number='ADM-TEST-03'),
  1, 'WardenA (no override) still creates students by role default');
SELECT pg_temp.assert_throws(
  $sql$DELETE FROM public.students WHERE admission_number='ADM-TEST-03'$sql$,
  'WardenA (no override) still cannot delete a student');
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
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013'); -- Accountant (payments_create default)
SELECT public.activate_allocation('11111111-1111-1111-1111-1111111100a4');
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a4' AND status='ACTIVE'), 1, 'payment staff can activate_allocation');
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

-- 4b) A Warden who may create invoices + payments but NOT view allocations: the
--     charge is still tied to the student's open allocation (read past their RLS
--     by fn_student_open_allocation_id), and a paid one still doesn't activate.
BEGIN;
UPDATE public.allocations SET status='PENDING_PAYMENT' WHERE id='11111111-1111-1111-1111-1111111100a2';
UPDATE public.role_assignments SET permissions = '{"invoices_create": true, "invoices_view": true, "payments_create": true, "allocations_view": false}'::jsonb
  WHERE tenant_id='11111111-1111-1111-1111-111111111111' AND user_id='00000000-0000-0000-0000-000000000011';
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011'); -- Warden_A_blockA, allocations_view=false
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2'), 0, 'precondition: warden cannot see the allocation');
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 100000, current_date, 'Warden unpaid');
SELECT public.fn_add_student_charge('11111111-1111-1111-1111-111111110002', 50000, current_date, 'Warden paid', 50000, 'CASH', NULL, NULL);
RESET ROLE;
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Warden unpaid' AND allocation_id='11111111-1111-1111-1111-1111111100a2'), 1, 'warden charge tied to the open allocation it cannot see');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.invoices WHERE notes='Opening dues: Warden paid' AND allocation_id='11111111-1111-1111-1111-1111111100a2' AND status='PAID'), 1, 'warden paid charge recorded');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.allocations WHERE id='11111111-1111-1111-1111-1111111100a2' AND status='PENDING_PAYMENT'), 1, 'warden paid charge does not activate the stay');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.deposit_ledger_entries WHERE allocation_id='11111111-1111-1111-1111-1111111100a2' AND entry_type='DEPOSIT_RECEIVED'), 0, 'warden paid charge credits no deposit');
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

SELECT '=== RLS TESTS COMPLETED ===' AS status;
