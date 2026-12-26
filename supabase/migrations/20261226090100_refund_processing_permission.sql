-- Who may process and complete a refund payout (audit PST-7).
--
-- Deploy after 20261226090000_easebuzz_reconcile.sql (uses refunds.gateway_refund_id) and BEFORE the
-- easebuzz-refund Edge Function, which calls can_process_refunds (it falls back to can_manage_refunds while
-- this migration is missing).
--
-- Problem: can_manage_refunds means "holds the `refunds` key". Since 20261212090000 a Warden can hold that
-- key, documented as "raise a refund REQUEST only", yet it was also the only check in
-- fn_start_refund_processing, fn_complete_refund and easebuzz-refund. A Warden could therefore start a
-- payout or mark an offline refund as paid through the API; only the screens prevented it.
--
-- Fix: private.can_process_refunds = Hostel Admin, or an Accountant whose `refunds` key is on. Raising and
-- reading refunds stays on can_manage_refunds (RLS policies are not touched). Both functions below are the
-- 20261217120000 definitions with only that check changed, plus one line: a retry of a FAILED gateway refund
-- also releases the failed attempt's gateway_refund_id. Owners and grants are kept by CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION private.can_process_refunds(_user_id uuid, _tenant_id uuid, _property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = _user_id
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND (
         ra.role = 'HOSTEL_ADMIN'::public.app_role
         OR (ra.role = 'ACCOUNTANT'::public.app_role
             AND private.staff_permission_allowed(ra.role, ra.permissions, 'refunds'))
       )
  );
$$;

COMMENT ON FUNCTION private.can_process_refunds(uuid, uuid, uuid) IS
  'May start / complete a refund payout: Hostel Admin, or Accountant with the refunds key. A Warden never '
  'may, even with that key (raise a request only: can_manage_refunds).';
REVOKE ALL ON FUNCTION private.can_process_refunds(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_process_refunds(uuid, uuid, uuid) TO authenticated, service_role;

-- Caller-only API wrapper (20261208092700 pattern).
CREATE OR REPLACE FUNCTION public.can_process_refunds(_user_id uuid, _tenant_id uuid, _property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
           WHEN CURRENT_USER NOT IN ('anon', 'authenticated') OR $1 = auth.uid()
             THEN private.can_process_refunds($1, $2, $3)
           ELSE false
         END
$$;

COMMENT ON FUNCTION public.can_process_refunds(uuid, uuid, uuid) IS
  'Caller-only API wrapper: a client may ask only about itself (first argument = auth.uid()). '
  'Implementation: private.can_process_refunds. Do not replace this with a helper body.';
REVOKE ALL ON FUNCTION public.can_process_refunds(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_process_refunds(uuid, uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_start_refund_processing(p_refund_id uuid)
RETURNS public.refunds LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_r public.refunds; v_uid uuid := auth.uid();
  v_pay_amount bigint; v_pay_provider text; v_others bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_r FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF v_r IS NULL THEN RAISE EXCEPTION 'Refund not found'; END IF;
  IF NOT private.can_process_refunds(v_uid, v_r.tenant_id, v_r.property_id) THEN
    RAISE EXCEPTION 'Not authorized to process refunds';
  END IF;

  SELECT amount_paise, provider INTO v_pay_amount, v_pay_provider FROM public.payments WHERE id = v_r.payment_id;

  IF v_r.status = 'APPROVED' THEN
    NULL;
  ELSIF v_r.status = 'FAILED' AND v_r.provider IS NOT NULL AND v_r.attempt_count < 5 THEN
    -- A FAILED refund is excluded from the in-flight sum, so make sure the amount
    -- is still refundable before trying again.
    PERFORM pg_advisory_xact_lock(hashtextextended('refund-amount:' || v_r.payment_id::text, 0));
    SELECT COALESCE(SUM(amount_paise), 0) INTO v_others FROM public.refunds
     WHERE payment_id = v_r.payment_id AND id <> v_r.id AND status NOT IN ('REJECTED', 'CANCELLED', 'FAILED');
    IF v_others + v_r.amount_paise > v_pay_amount THEN
      RAISE EXCEPTION 'Cannot retry: the refundable balance of the payment is no longer enough';
    END IF;
  ELSE
    RAISE EXCEPTION 'Refund is not approved (status=%)', v_r.status;
  END IF;

  UPDATE public.refunds SET
    status = 'PROCESSING',
    provider = CASE WHEN v_pay_provider IN ('easebuzz', 'razorpay') THEN v_pay_provider ELSE provider END,
    -- A retry is a new gateway attempt (Easebuzz: new merchant_refund_id), so the failed attempt's
    -- reference is released; it stays in audit_logs / webhook_events.
    provider_refund_ref = CASE WHEN v_r.status = 'FAILED' THEN NULL ELSE provider_refund_ref END,
    gateway_refund_id = CASE WHEN v_r.status = 'FAILED' THEN NULL ELSE gateway_refund_id END,
    provider_status = CASE WHEN v_r.status = 'FAILED' THEN NULL ELSE provider_status END,
    processing_started_by = v_uid, processing_started_at = now(),
    attempt_count = attempt_count + 1, last_attempt_at = now(),
    failure_reason = NULL, last_error = NULL
  WHERE id = p_refund_id
  RETURNING * INTO v_r;
  RETURN v_r;
END $$;

CREATE OR REPLACE FUNCTION public.fn_complete_refund(
  p_refund_id uuid, p_decision text, p_provider_refund_ref text DEFAULT NULL, p_failure_reason text DEFAULT NULL
) RETURNS public.refunds
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_r public.refunds; v_uid uuid := auth.uid(); v_provider text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  IF p_decision NOT IN ('COMPLETED', 'FAILED') THEN
    RAISE EXCEPTION 'p_decision must be COMPLETED or FAILED';
  END IF;

  SELECT * INTO v_r FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF v_r IS NULL THEN RAISE EXCEPTION 'Refund not found'; END IF;
  IF NOT private.can_process_refunds(v_uid, v_r.tenant_id, v_r.property_id) THEN
    RAISE EXCEPTION 'Not authorized to process refunds';
  END IF;
  IF v_r.status <> 'PROCESSING' THEN
    RAISE EXCEPTION 'Refund is not being processed (status=%)', v_r.status;
  END IF;

  SELECT provider INTO v_provider FROM public.payments WHERE id = v_r.payment_id;
  IF v_provider IN ('easebuzz', 'razorpay') OR v_r.provider IS NOT NULL THEN
    RAISE EXCEPTION 'This refund goes through the payment gateway: it is completed or failed only by the gateway''s confirmation (use "Check status" or "Retry")';
  END IF;
  IF p_decision = 'COMPLETED' AND (p_provider_refund_ref IS NULL OR btrim(p_provider_refund_ref) = '') THEN
    RAISE EXCEPTION 'A transaction reference is required to mark a refund completed';
  END IF;
  IF p_decision = 'FAILED' AND (p_failure_reason IS NULL OR btrim(p_failure_reason) = '') THEN
    RAISE EXCEPTION 'A failure reason is required';
  END IF;

  UPDATE public.refunds SET
    status = p_decision,
    processed_by = v_uid,
    provider_refund_ref = COALESCE(p_provider_refund_ref, v_r.provider_refund_ref),
    completed_at = CASE WHEN p_decision = 'COMPLETED' THEN now() ELSE v_r.completed_at END,
    failure_reason = CASE WHEN p_decision = 'FAILED' THEN p_failure_reason ELSE v_r.failure_reason END
  WHERE id = p_refund_id
  RETURNING * INTO v_r;

  IF p_decision = 'COMPLETED' THEN
    PERFORM public.fn_finalize_completed_refund(v_r.id);
  END IF;
  RETURN v_r;
END $$;
