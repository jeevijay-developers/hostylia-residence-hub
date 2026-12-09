-- =============================================================================
-- BED1 (2026-12-09): allocate a bed to an EXISTING student, atomically, including re-allocation after
-- a move-out. Runs after the whole 20261208 batch and 20261209090100 (needs the private.* permission
-- helpers of 20261208092700 and the PRM1 staff catalog).
--
-- Problem (owner, 2026-12-09): "There is no option to re-allocate a bed to a specific student. We
-- have to add a new student if the bed gets de-allocated or removed from the student."
--   * complete_move_out leaves the student MOVED_OUT with no open allocation. The web Allocate Bed
--     dialog and the Students "Assign bed" action only offered APPLICANT / VERIFIED students, so a
--     returning resident could only come back as a duplicate student record (which the duplicate
--     guards of 20261106090000 then refuse).
--   * The web createAllocation server function wrote the allocation and its agreement as two separate
--     client requests (allocation insert, agreement insert, then agreement_id update): a failure in
--     between left a PENDING_AGREEMENT allocation holding a bed with no agreement to sign, and there
--     was no audit row for the allocation.
--
-- Fix: public.fn_allocate_student_bed(...) - ONE transaction for the whole allocation step that the
-- admission flow (fn_admit_student) and the allocation board already perform:
--   allocation PENDING_AGREEMENT + SENT click-consent agreement + agreement_id link
--   (+ MOVED_OUT -> VERIFIED for a returning resident) + audit row.
-- ACTIVE is still never set here: it happens only when the student signs and the first fee-plan
-- invoice is paid (advance_allocation_after_signing -> activate_allocation), exactly as for a new
-- admission. Billing is unchanged (first invoice on signing, then fn_generate_invoices).
--
-- Authorization (SECURITY DEFINER bypasses RLS, so the allocation policies are mirrored explicitly):
--   * HOSTEL_ADMIN of the student's tenant ("allocations admin all"), or
--   * staff holding allocations_create (private.can_create_allocations, PRM1 catalog: off by default
--     for a Warden) whose write scope covers the bed's property AND block
--     (private.warden_can_write_scope), the same pair "allocations warden write" + swap_allocation_bed
--     check. An Accountant never holds allocations_create under PRM1.
--   A missing student and a student the caller may not allocate for get the same 42501, so the RPC is
--   no oracle for other tenants' student ids.
--
-- Rules:
--   * the student is live (not archived) and APPLICANT / VERIFIED / ACTIVE / NOTICE_GIVEN / MOVED_OUT
--     (REJECTED must be restored to applicant first); they hold NO open allocation (the statuses of
--     uidx_allocations_active_student) - a student who already holds a bed uses swap_allocation_bed;
--   * the bed is live, VACANT, in an ACTIVE room of the student's own property, with no open
--     allocation; the fee plan is ACTIVE, live and of the same property;
--   * row locks: the student row (serialises two allocations of one student) and then the bed row
--     (serialises two allocations of one bed; fn_guard_allocation_bed re-locks it on insert);
--   * idempotency (contract 0.5): optional p_request_id stored on allocations.client_request_id
--     (unique per tenant). A replay by the same user with the SAME request (student, bed, fee plan,
--     dates, rent, deposit, billing day, notice period) returns the original allocation with
--     replayed = true and writes nothing; the key reused by someone else or with any of those
--     changed fails IDEMPOTENCY_KEY_REUSED (a changed retry must never be reported as done).
--
-- Errors: RAISE ... USING ERRCODE, HINT = machine code (contract 0.3):
--   28000 NOT_AUTHENTICATED, 22023 ALLOCATION_INPUT_INVALID, 42501 ALLOCATION_FORBIDDEN,
--   55000 STUDENT_NOT_ELIGIBLE, 55000 STUDENT_HAS_OPEN_ALLOCATION, P0002 BED_NOT_FOUND,
--   22023 BED_PROPERTY_MISMATCH, 55000 BED_NOT_VACANT, 22023 FEE_PLAN_INVALID,
--   23505 IDEMPOTENCY_KEY_REUSED.
--
-- Web: src/lib/student.functions.ts createAllocation calls this RPC first and keeps its previous
-- two-request path only while the RPC is not deployed (PGRST202 / 42883).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Idempotency key on allocations (same pattern as invoices / payments.client_request_id)
-- -----------------------------------------------------------------------------
ALTER TABLE public.allocations ADD COLUMN IF NOT EXISTS client_request_id uuid;

COMMENT ON COLUMN public.allocations.client_request_id IS
  'Idempotency key of the fn_allocate_student_bed request that created this allocation (unique per tenant).';

CREATE UNIQUE INDEX IF NOT EXISTS uniq_allocations_tenant_client_request
  ON public.allocations (tenant_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. fn_allocate_student_bed
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_allocate_student_bed(
  p_student_id uuid,
  p_bed_id uuid,
  p_fee_plan_id uuid,
  p_start_date date,
  p_rent_snapshot_paise bigint,
  p_deposit_snapshot_paise bigint DEFAULT 0,
  p_billing_cycle_day integer DEFAULT 1,
  p_notice_period_days integer DEFAULT 30,
  p_expected_end_date date DEFAULT NULL,
  p_lock_in_until date DEFAULT NULL,
  p_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_open constant text[] := ARRAY['PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION'];
  v_eligible constant text[] := ARRAY['APPLICANT', 'VERIFIED', 'ACTIVE', 'NOTICE_GIVEN', 'MOVED_OUT'];
  v_uid uuid := auth.uid();
  v_student public.students%ROWTYPE;
  v_bed public.beds%ROWTYPE;
  v_room_status text;
  v_room_deleted timestamptz;
  v_existing public.allocations%ROWTYPE;
  v_alloc_id uuid;
  v_agreement_id uuid;
  v_new_status text;
  v_reallocated boolean;
  v_prior_stays integer;
  v_constraint text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  -- Input shape (the web Zod schema allocationCreateSchema enforces the same).
  IF p_student_id IS NULL OR p_bed_id IS NULL OR p_fee_plan_id IS NULL OR p_start_date IS NULL THEN
    RAISE EXCEPTION 'Student, bed, fee plan and start date are required'
      USING ERRCODE = '22023', HINT = 'ALLOCATION_INPUT_INVALID';
  END IF;
  IF p_rent_snapshot_paise IS NULL OR p_rent_snapshot_paise < 0
     OR p_deposit_snapshot_paise IS NULL OR p_deposit_snapshot_paise < 0 THEN
    RAISE EXCEPTION 'Rent and deposit must be zero or more'
      USING ERRCODE = '22023', HINT = 'ALLOCATION_INPUT_INVALID';
  END IF;
  IF p_billing_cycle_day IS NULL OR p_billing_cycle_day NOT BETWEEN 1 AND 28 THEN
    RAISE EXCEPTION 'Billing day must be between 1 and 28'
      USING ERRCODE = '22023', HINT = 'ALLOCATION_INPUT_INVALID';
  END IF;
  IF p_notice_period_days IS NULL OR p_notice_period_days < 0 THEN
    RAISE EXCEPTION 'Notice period cannot be negative'
      USING ERRCODE = '22023', HINT = 'ALLOCATION_INPUT_INVALID';
  END IF;
  IF (p_expected_end_date IS NOT NULL AND p_expected_end_date < p_start_date)
     OR (p_lock_in_until IS NOT NULL AND p_lock_in_until < p_start_date) THEN
    RAISE EXCEPTION 'End and lock-in dates cannot be before the start date'
      USING ERRCODE = '22023', HINT = 'ALLOCATION_INPUT_INVALID';
  END IF;

  -- Authorize on the student's property BEFORE revealing anything about the student (a replay
  -- included). Unknown student = the same answer as a student the caller may not allocate for.
  SELECT * INTO v_student FROM public.students WHERE id = p_student_id;
  IF NOT FOUND OR NOT (
       private.has_tenant_role(v_uid, v_student.tenant_id, 'HOSTEL_ADMIN')
       OR private.has_operational_permission_property(v_uid, v_student.tenant_id, v_student.property_id, 'allocations_create')
     ) THEN
    RAISE EXCEPTION 'Not authorized to allocate a bed to this student'
      USING ERRCODE = '42501', HINT = 'ALLOCATION_FORBIDDEN';
  END IF;

  IF p_request_id IS NOT NULL THEN
    -- Serialise concurrent retries of the same intent, then look for the original.
    PERFORM pg_advisory_xact_lock(hashtextextended('allocate-bed:' || p_request_id::text, 0));
    SELECT * INTO v_existing
      FROM public.allocations
     WHERE tenant_id = v_student.tenant_id
       AND client_request_id = p_request_id
     ORDER BY created_at
     LIMIT 1;
    IF FOUND THEN
      -- Only an identical request is a replay. Any difference (another bed, fee plan, date or
      -- amount) is a different intent under an old key: refuse it rather than report the
      -- original allocation as the result of the changed request.
      IF v_existing.created_by IS DISTINCT FROM v_uid
         OR v_existing.student_id IS DISTINCT FROM p_student_id
         OR v_existing.bed_id IS DISTINCT FROM p_bed_id
         OR v_existing.fee_plan_id IS DISTINCT FROM p_fee_plan_id
         OR v_existing.start_date IS DISTINCT FROM p_start_date
         OR v_existing.expected_end_date IS DISTINCT FROM p_expected_end_date
         OR v_existing.lock_in_until IS DISTINCT FROM p_lock_in_until
         OR v_existing.rent_snapshot_paise IS DISTINCT FROM p_rent_snapshot_paise
         OR v_existing.deposit_snapshot_paise IS DISTINCT FROM p_deposit_snapshot_paise
         OR v_existing.billing_cycle_day IS DISTINCT FROM p_billing_cycle_day
         OR v_existing.notice_period_days IS DISTINCT FROM p_notice_period_days THEN
        RAISE EXCEPTION 'This request key was already used for a different allocation'
          USING ERRCODE = '23505', HINT = 'IDEMPOTENCY_KEY_REUSED';
      END IF;
      RETURN jsonb_build_object(
        'allocation_id', v_existing.id,
        'agreement_id', v_existing.agreement_id,
        'student_id', v_existing.student_id,
        'bed_id', v_existing.bed_id,
        'student_status', (SELECT s.status FROM public.students s WHERE s.id = v_existing.student_id),
        'reallocated', NULL,
        'replayed', true
      );
    END IF;
  END IF;

  -- Lock the student: two allocations of the same student serialise here.
  SELECT * INTO v_student FROM public.students WHERE id = p_student_id FOR UPDATE;
  IF v_student.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This student is archived. Restore them before allocating a bed.'
      USING ERRCODE = '55000', HINT = 'STUDENT_NOT_ELIGIBLE';
  END IF;
  IF NOT (v_student.status = ANY (v_eligible)) THEN
    RAISE EXCEPTION 'A % student cannot be allocated a bed. Restore them to applicant first.', v_student.status
      USING ERRCODE = '55000', HINT = 'STUDENT_NOT_ELIGIBLE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.allocations a
     WHERE a.student_id = p_student_id AND a.deleted_at IS NULL AND a.status = ANY (v_open)
  ) THEN
    RAISE EXCEPTION 'This student already has an active or pending allocation. Use Change bed instead.'
      USING ERRCODE = '55000', HINT = 'STUDENT_HAS_OPEN_ALLOCATION';
  END IF;

  -- Lock the bed: two allocations of the same bed serialise here.
  SELECT * INTO v_bed FROM public.beds WHERE id = p_bed_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_bed.tenant_id IS DISTINCT FROM v_student.tenant_id THEN
    RAISE EXCEPTION 'Bed not found' USING ERRCODE = 'P0002', HINT = 'BED_NOT_FOUND';
  END IF;
  IF v_bed.property_id IS DISTINCT FROM v_student.property_id THEN
    RAISE EXCEPTION 'This bed is in a different property from the student'
      USING ERRCODE = '22023', HINT = 'BED_PROPERTY_MISMATCH';
  END IF;

  -- Block scope: an Admin anywhere in the tenant; anyone else needs allocations_create AND write
  -- scope on the bed's own block (a Block A warden cannot fill a Block B bed).
  IF NOT (
       private.has_tenant_role(v_uid, v_bed.tenant_id, 'HOSTEL_ADMIN')
       OR (
         private.can_create_allocations(v_uid, v_bed.tenant_id, v_bed.property_id, v_bed.block_id)
         AND private.warden_can_write_scope(v_uid, v_bed.tenant_id, v_bed.property_id, v_bed.block_id)
       )
     ) THEN
    RAISE EXCEPTION 'Not authorized to allocate this bed'
      USING ERRCODE = '42501', HINT = 'ALLOCATION_FORBIDDEN';
  END IF;

  SELECT r.status, r.deleted_at INTO v_room_status, v_room_deleted
    FROM public.rooms r WHERE r.id = v_bed.room_id;
  IF v_bed.status IS DISTINCT FROM 'VACANT'
     OR v_room_status IS DISTINCT FROM 'ACTIVE'
     OR v_room_deleted IS NOT NULL
     OR EXISTS (
       SELECT 1 FROM public.allocations a
        WHERE a.bed_id = v_bed.id AND a.deleted_at IS NULL AND a.status = ANY (v_open)
     ) THEN
    RAISE EXCEPTION 'This bed is not vacant (%). Pick another bed.', v_bed.status
      USING ERRCODE = '55000', HINT = 'BED_NOT_VACANT';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.fee_plans fp
     WHERE fp.id = p_fee_plan_id
       AND fp.tenant_id = v_bed.tenant_id
       AND fp.property_id = v_bed.property_id
       AND fp.status = 'ACTIVE'
       AND fp.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Pick an active fee plan of this property'
      USING ERRCODE = '22023', HINT = 'FEE_PLAN_INVALID';
  END IF;

  SELECT count(*) INTO v_prior_stays
    FROM public.allocations a
   WHERE a.student_id = p_student_id AND a.deleted_at IS NULL;
  v_reallocated := v_student.status IN ('MOVED_OUT', 'ACTIVE', 'NOTICE_GIVEN') OR v_prior_stays > 0;

  -- The insert fires validate_allocation_hierarchy, fn_guard_allocation_bed (re-locks the bed) and
  -- fn_flip_bed_status (VACANT -> OCCUPIED), exactly as the client insert did.
  BEGIN
    INSERT INTO public.allocations (
      tenant_id, property_id, student_id, bed_id, room_id, floor_id, block_id, fee_plan_id,
      status, start_date, expected_end_date, rent_snapshot_paise, deposit_snapshot_paise,
      billing_cycle_day, lock_in_until, notice_period_days, created_by, client_request_id
    ) VALUES (
      v_bed.tenant_id, v_bed.property_id, p_student_id, v_bed.id, v_bed.room_id, v_bed.floor_id, v_bed.block_id,
      p_fee_plan_id, 'PENDING_AGREEMENT', p_start_date, p_expected_end_date, p_rent_snapshot_paise,
      p_deposit_snapshot_paise, p_billing_cycle_day, p_lock_in_until, p_notice_period_days, v_uid, p_request_id
    )
    RETURNING id INTO v_alloc_id;
  EXCEPTION WHEN unique_violation THEN
    -- Belt and braces: the student / bed row locks and the advisory lock above already serialise
    -- every writer that goes through this function.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'uidx_allocations_active_bed' THEN
      RAISE EXCEPTION 'This bed is not vacant. Pick another bed.'
        USING ERRCODE = '55000', HINT = 'BED_NOT_VACANT';
    ELSIF v_constraint = 'uniq_allocations_tenant_client_request' THEN
      RAISE EXCEPTION 'This request key was already used for a different allocation'
        USING ERRCODE = '23505', HINT = 'IDEMPOTENCY_KEY_REUSED';
    END IF;
    RAISE EXCEPTION 'This student already has an active or pending allocation. Use Change bed instead.'
      USING ERRCODE = '55000', HINT = 'STUDENT_HAS_OPEN_ALLOCATION';
  END;

  INSERT INTO public.agreements (
    tenant_id, property_id, student_id, allocation_id, template_version, status, sent_at,
    signature_method, created_by
  ) VALUES (
    v_bed.tenant_id, v_bed.property_id, p_student_id, v_alloc_id, 'v1', 'SENT', now(),
    'CLICK_CONSENT', v_uid
  )
  RETURNING id INTO v_agreement_id;

  UPDATE public.allocations SET agreement_id = v_agreement_id WHERE id = v_alloc_id;

  -- A returning resident re-enters the pre-move-in part of the lifecycle (VERIFIED: they were
  -- admitted before), so the Students tab and every "holds a pending bed" rule treat them like any
  -- admitted student awaiting move-in. Their previous stay stays in allocations (actual_end_date).
  v_new_status := v_student.status;
  IF v_student.status = 'MOVED_OUT' THEN
    v_new_status := 'VERIFIED';
    UPDATE public.students
       SET status = 'VERIFIED', moved_out_at = NULL
     WHERE id = p_student_id;
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, property_id, actor_user_id, action, entity_type, entity_id, before_data, after_data
  ) VALUES (
    v_bed.tenant_id, v_bed.property_id, v_uid,
    CASE WHEN v_reallocated THEN 'BED_REALLOCATED' ELSE 'BED_ALLOCATED' END,
    'allocations', v_alloc_id,
    jsonb_build_object(
      'student_status', v_student.status,
      'moved_out_at', v_student.moved_out_at,
      'bed_status', v_bed.status
    ),
    jsonb_build_object(
      'student_id', p_student_id,
      'student_status', v_new_status,
      'bed_id', v_bed.id,
      'room_id', v_bed.room_id,
      'fee_plan_id', p_fee_plan_id,
      'agreement_id', v_agreement_id,
      'start_date', p_start_date,
      'rent_snapshot_paise', p_rent_snapshot_paise,
      'deposit_snapshot_paise', p_deposit_snapshot_paise,
      'billing_cycle_day', p_billing_cycle_day,
      'notice_period_days', p_notice_period_days,
      'client_request_id', p_request_id
    )
  );

  RETURN jsonb_build_object(
    'allocation_id', v_alloc_id,
    'agreement_id', v_agreement_id,
    'student_id', p_student_id,
    'bed_id', v_bed.id,
    'student_status', v_new_status,
    'reallocated', v_reallocated,
    'replayed', false
  );
END $$;

COMMENT ON FUNCTION public.fn_allocate_student_bed(uuid, uuid, uuid, date, bigint, bigint, integer, integer, date, date, uuid) IS
  'BED1: atomic bed allocation for an existing student (incl. re-allocation after move-out): PENDING_AGREEMENT allocation + SENT agreement + audit, row-locked and idempotent.';

REVOKE ALL ON FUNCTION public.fn_allocate_student_bed(uuid, uuid, uuid, date, bigint, bigint, integer, integer, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_allocate_student_bed(uuid, uuid, uuid, date, bigint, bigint, integer, integer, date, date, uuid) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('BED1') ON CONFLICT DO NOTHING;
