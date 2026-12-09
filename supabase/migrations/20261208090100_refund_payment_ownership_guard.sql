-- B20 / S1: refund ownership guard.
--
-- Problem: refunds_student_insert only checks can_student_edit_finance(student_id), and
-- fn_refunds_guard_amount never checks that the referenced payment belongs to that student,
-- tenant or property. A student could raise a refund row naming THEIR OWN student_id against
-- ANOTHER student's (or another tenant's) payment_id. Staff inserts had the same gap: nothing tied
-- the ids on the refund row to the payment it refunds.
--
-- Fix: a BEFORE INSERT / UPDATE OF <ownership columns> trigger that loads the payment by payment_id
-- and requires the refund's tenant_id, property_id and student_id to equal the payment's. A NULL
-- tenant_id / property_id is filled from the payment first (both columns are NOT NULL, so this only
-- makes an insert that omitted them land on the payment's scope; RLS WITH CHECK is evaluated on the
-- final row, after BEFORE triggers, so the derived values are still authorized by policy).
-- student_id is never derived: it must match exactly. A non-null allocation_id must belong to the
-- same tenant and student.
--
-- Trigger ordering: BEFORE ROW triggers fire in name order. Existing BEFORE INSERT triggers are
--   trg_refund_maker_checker, trg_refund_number (advisory lock + numbering by property_id),
--   trg_refunds_guard_amount (advisory lock + balance math), trg_refunds_guard_deposit.
-- This trigger is named trg_refund_0_guard_ownership so it fires FIRST ('0' sorts before 'm'):
-- a mismatched row is rejected before any advisory lock is taken, and a derived property_id is in
-- place before trg_refund_number uses it. (Contract v1 named it trg_refunds_0_guard_ownership, which
-- would fire after trg_refund_number; the contract file was updated to this name.)
--
-- Unchanged: every existing guard and message ('Payment not found', 'A simulated payment cannot be
-- refunded', 'Only a captured payment can be refunded (payment status: %)', 'Refund amount exceeds
-- the refundable payment balance ...', deposit guard messages). The staff path
-- (src/lib/finance.functions.ts initiateRefund) copies tenant_id/property_id/student_id from the
-- payment row, so it always matches. Live data check (2026-12-07): 0 existing refunds mismatch
-- their payment or allocation, so UPDATEs of existing rows are unaffected.
--
-- Errors:
--   'Payment not found'                                   P0002 REFUND_PAYMENT_NOT_FOUND
--   'This payment does not belong to this student'        42501 REFUND_PAYMENT_MISMATCH
--   'This allocation does not belong to this student'     42501 REFUND_ALLOCATION_MISMATCH

CREATE OR REPLACE FUNCTION public.fn_refunds_guard_ownership()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pay_tenant   uuid;
  v_pay_property uuid;
  v_pay_student  uuid;
  v_alloc_tenant  uuid;
  v_alloc_student uuid;
BEGIN
  SELECT p.tenant_id, p.property_id, p.student_id
    INTO v_pay_tenant, v_pay_property, v_pay_student
    FROM public.payments p
   WHERE p.id = NEW.payment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found'
      USING ERRCODE = 'P0002', HINT = 'REFUND_PAYMENT_NOT_FOUND';
  END IF;

  -- Derive the scope columns only when the caller left them out.
  IF NEW.tenant_id IS NULL THEN
    NEW.tenant_id := v_pay_tenant;
  END IF;
  IF NEW.property_id IS NULL THEN
    NEW.property_id := v_pay_property;
  END IF;

  IF NEW.tenant_id IS DISTINCT FROM v_pay_tenant
     OR NEW.property_id IS DISTINCT FROM v_pay_property
     OR NEW.student_id IS DISTINCT FROM v_pay_student THEN
    RAISE EXCEPTION 'This payment does not belong to this student'
      USING ERRCODE = '42501', HINT = 'REFUND_PAYMENT_MISMATCH';
  END IF;

  IF NEW.allocation_id IS NOT NULL THEN
    SELECT a.tenant_id, a.student_id
      INTO v_alloc_tenant, v_alloc_student
      FROM public.allocations a
     WHERE a.id = NEW.allocation_id;

    IF NOT FOUND
       OR v_alloc_tenant IS DISTINCT FROM NEW.tenant_id
       OR v_alloc_student IS DISTINCT FROM NEW.student_id THEN
      RAISE EXCEPTION 'This allocation does not belong to this student'
        USING ERRCODE = '42501', HINT = 'REFUND_ALLOCATION_MISMATCH';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.fn_refunds_guard_ownership() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_refunds_guard_ownership() TO service_role;

DROP TRIGGER IF EXISTS trg_refund_0_guard_ownership ON public.refunds;
CREATE TRIGGER trg_refund_0_guard_ownership
  BEFORE INSERT OR UPDATE OF payment_id, tenant_id, property_id, student_id, allocation_id
  ON public.refunds
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_refunds_guard_ownership();

INSERT INTO public.backend_capabilities (key) VALUES ('B20') ON CONFLICT DO NOTHING;
