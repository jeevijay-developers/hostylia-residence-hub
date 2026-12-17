-- Payment gateway switch: Razorpay → Easebuzz (owner decision 2026-12-17).
--
-- Deploy order: apply THIS migration first, then deploy easebuzz-create-order / easebuzz-webhook /
-- easebuzz-refund (the webhook calls fn_record_gateway_payment with p_provider = 'easebuzz', which the
-- previous version refused).
--
-- Every function below is the latest definition (migrations 20261208093200 and 20261109090000) with only
-- the gateway-specific parts changed:
--   1. fn_record_gateway_payment     accepts 'easebuzz' (and still 'razorpay' for old rows); audit source
--                                    names the provider's webhook.
--   2. fn_start_refund_processing    marks a refund of an Easebuzz payment as a gateway refund; a retry of
--                                    a FAILED gateway refund releases the failed attempt's reference, since
--                                    each Easebuzz attempt has its own merchant_refund_id.
--   3. fn_record_refund_gateway_result  records the payment's real gateway instead of a fixed 'razorpay'.
--   4. fn_complete_refund            an Easebuzz refund cannot be completed by hand either.
--   5. trg_payments_stale_payment_orders  gateway captures (either provider) cancel other open orders
--                                    inside fn_record_gateway_payment, so the trigger skips both.
--   6. fn_payment_capture_health     watches Easebuzz webhook_events too.
-- CREATE OR REPLACE keeps each function's owner and grants (same signatures).

-- -----------------------------------------------------------------------------
-- fn_record_gateway_payment
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_record_gateway_payment(
  p_provider text,
  p_order_ref text,
  p_payment_ref text,
  p_amount_paise bigint,
  p_mode text,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice_id uuid;
  v_inv public.invoices;
  v_po public.payment_orders;
  v_existing public.payments;
  v_payment_id uuid;
  v_payable boolean := false;
  v_balance_before bigint := 0;
  v_excess bigint := 0;
  v_reason text;
  v_eligible boolean := false;
  v_alloc uuid;
  v_activated boolean := false;
  v_mode text := upper(btrim(COALESCE(p_mode, 'OTHER')));
  v_meta jsonb;
  r record;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_provider IS NULL OR p_provider NOT IN ('easebuzz', 'razorpay') THEN
    RAISE EXCEPTION 'Unsupported provider.' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(COALESCE(p_order_ref, '')), '') IS NULL
     OR NULLIF(btrim(COALESCE(p_payment_ref, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Order and payment references are required.' USING ERRCODE = '22023';
  END IF;
  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RAISE EXCEPTION 'Amount must be a positive number of paise.' USING ERRCODE = '22023';
  END IF;
  IF v_mode NOT IN ('UPI', 'CARD', 'NETBANKING', 'OTHER') THEN
    v_mode := 'OTHER';
  END IF;

  -- Lock order: invoice, then order (same order as voidInvoice -> trigger and the cash path).
  SELECT po.invoice_id INTO v_invoice_id
    FROM public.payment_orders po
   WHERE po.provider = p_provider AND po.provider_order_ref = p_order_ref;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'ORDER_NOT_FOUND');
  END IF;
  IF v_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = v_invoice_id FOR UPDATE;
  END IF;
  SELECT * INTO v_po
    FROM public.payment_orders po
   WHERE po.provider = p_provider AND po.provider_order_ref = p_order_ref
     FOR UPDATE;

  -- Idempotent: a redelivered event finds its payment and changes nothing else.
  SELECT * INTO v_existing
    FROM public.payments p
   WHERE p.provider = p_provider AND p.provider_payment_ref = p_payment_ref;
  IF FOUND THEN
    UPDATE public.payment_orders SET status = 'PAID' WHERE id = v_po.id AND status <> 'PAID';
    -- Only the webhook fallback path (pre-migration) can leave a recorded payment without its
    -- activation; it stores activation_eligible explicitly. Payments recorded before this change carry
    -- no flag and are never re-activated here.
    IF v_existing.metadata -> 'activation_eligible' = 'true'::jsonb
       AND v_inv.id IS NOT NULL AND v_inv.fee_plan_id IS NOT NULL THEN
      SELECT a.id INTO v_alloc
        FROM public.allocations a
       WHERE a.student_id = v_po.student_id AND a.status = 'PENDING_PAYMENT'
       ORDER BY a.created_at DESC
       LIMIT 1;
      IF v_alloc IS NOT NULL THEN
        PERFORM public.activate_allocation(v_alloc);
        v_activated := true;
      END IF;
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'DUPLICATE',
      'payment_id', v_existing.id,
      'needs_reconciliation', COALESCE(v_existing.metadata -> 'needs_reconciliation' = 'true'::jsonb, false),
      'reason', v_existing.metadata ->> 'reconciliation_reason',
      'allocation_activated', v_activated);
  END IF;

  v_payable := v_inv.id IS NOT NULL
               AND v_inv.deleted_at IS NULL
               AND v_inv.status IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'PARTIALLY_REFUNDED');
  v_balance_before := CASE WHEN v_payable THEN v_inv.balance_paise ELSE 0 END;
  v_excess := CASE WHEN v_po.invoice_id IS NULL THEN 0
                   ELSE GREATEST(p_amount_paise - v_balance_before, 0) END;
  v_reason := CASE
    WHEN v_po.invoice_id IS NULL THEN NULL
    WHEN NOT v_payable THEN 'invoice_not_payable'
    WHEN v_excess > 0 THEN 'exceeds_balance'
    WHEN v_po.status NOT IN ('CREATED', 'PENDING', 'PAID') OR v_po.amount_paise <> p_amount_paise
      THEN 'stale_order'
    ELSE NULL
  END;
  v_eligible := v_payable AND v_balance_before > 0;

  v_meta := CASE WHEN jsonb_typeof(p_payload) = 'object' THEN p_payload ELSE '{}'::jsonb END
            || jsonb_build_object('activation_eligible', v_eligible);
  IF v_reason IS NOT NULL THEN
    v_meta := v_meta || jsonb_build_object(
      'needs_reconciliation', true,
      'reconciliation_reason', v_reason,
      'overpaid_paise', v_excess,
      'balance_before_paise', v_balance_before,
      'invoice_status_at_capture', v_inv.status,
      'invoice_deleted_at_capture', v_inv.deleted_at,
      'order_status_at_capture', v_po.status,
      'order_amount_paise', v_po.amount_paise);
  END IF;

  -- The money was captured, so the payment is always recorded (against the order's invoice, as before:
  -- fn_recompute_invoice ignores VOID invoices, and the flag above tells staff what to reverse).
  INSERT INTO public.payments (
    tenant_id, property_id, student_id, invoice_id, payment_order_id, payment_number, mode,
    provider, provider_payment_ref, provider_order_ref, amount_paise, status, paid_at, metadata
  ) VALUES (
    v_po.tenant_id, v_po.property_id, v_po.student_id, v_po.invoice_id, v_po.id, '', v_mode,
    p_provider, p_payment_ref, p_order_ref, p_amount_paise, 'CAPTURED', now(), v_meta
  )
  ON CONFLICT (provider, provider_payment_ref) WHERE provider_payment_ref IS NOT NULL DO NOTHING
  RETURNING id INTO v_payment_id;

  IF v_payment_id IS NULL THEN
    -- Recorded by a concurrent transaction between our check and insert (cannot normally happen while
    -- we hold the order lock); treat it as the duplicate it is.
    SELECT p.id INTO v_payment_id
      FROM public.payments p
     WHERE p.provider = p_provider AND p.provider_payment_ref = p_payment_ref;
    RETURN jsonb_build_object('outcome', 'DUPLICATE', 'payment_id', v_payment_id,
                              'needs_reconciliation', false, 'reason', NULL,
                              'allocation_activated', false);
  END IF;

  UPDATE public.payment_orders SET status = 'PAID' WHERE id = v_po.id AND status <> 'PAID';
  -- The invoice balance just changed: any other open checkout order for it is stale.
  IF v_po.invoice_id IS NOT NULL THEN
    UPDATE public.payment_orders
       SET status = 'CANCELLED',
           idempotency_key = idempotency_key || ':cancelled:' || id::text
     WHERE invoice_id = v_po.invoice_id
       AND id <> v_po.id
       AND status IN ('CREATED', 'PENDING');
  END IF;

  -- First payment on a fresh allocation (RULES.md 19.3/19.5): only for a fee-plan invoice that was still
  -- payable with a positive balance. activate_allocation is a no-op unless PENDING_PAYMENT.
  IF v_eligible AND v_inv.fee_plan_id IS NOT NULL THEN
    SELECT a.id INTO v_alloc
      FROM public.allocations a
     WHERE a.student_id = v_po.student_id AND a.status = 'PENDING_PAYMENT'
     ORDER BY a.created_at DESC
     LIMIT 1;
    IF v_alloc IS NOT NULL THEN
      PERFORM public.activate_allocation(v_alloc);
      v_activated := true;
    END IF;
  END IF;

  IF v_reason IS NOT NULL THEN
    -- Flag for staff. Best effort: a notification problem must never undo the recorded payment.
    BEGIN
      INSERT INTO public.audit_logs (
        tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data, metadata
      ) VALUES (
        v_po.tenant_id, v_po.property_id, NULL, 'PAYMENT_NEEDS_RECONCILIATION', 'payments', v_payment_id,
        jsonb_build_object(
          'reason', v_reason, 'amount_paise', p_amount_paise, 'overpaid_paise', v_excess,
          'balance_before_paise', v_balance_before, 'invoice_id', v_po.invoice_id,
          'invoice_status', v_inv.status, 'payment_order_id', v_po.id, 'order_status', v_po.status),
        jsonb_build_object('source', p_provider || '-webhook', 'provider_payment_ref', p_payment_ref)
      );

      FOR r IN
        SELECT DISTINCT ON (ra.user_id) ra.user_id, ra.role
          FROM public.role_assignments ra
         WHERE ra.tenant_id = v_po.tenant_id
           AND ra.role IN ('HOSTEL_ADMIN', 'ACCOUNTANT')
           AND ra.is_active = true
           AND ra.revoked_at IS NULL
           AND (ra.property_id IS NULL OR ra.property_id = v_po.property_id)
           AND ra.user_id IS NOT NULL
           AND public.fn_profile_is_reachable(ra.user_id)
         ORDER BY ra.user_id, CASE ra.role WHEN 'HOSTEL_ADMIN' THEN 0 ELSE 1 END
      LOOP
        PERFORM public.fn_enqueue_in_app_notification(
          v_po.tenant_id, v_po.property_id, r.user_id,
          'PAYMENT_NEEDS_RECONCILIATION',
          CASE r.role WHEN 'ACCOUNTANT' THEN 'payment_reconciliation_accountant'
                      ELSE 'payment_reconciliation_admin' END,
          jsonb_build_object(
            'title', 'Online payment needs review',
            'body', '₹' || to_char(p_amount_paise / 100.0, 'FM99,99,99,99,990.00')
                    || CASE v_reason
                         WHEN 'invoice_not_payable' THEN ' paid on an invoice that is not open'
                         WHEN 'exceeds_balance' THEN ' paid; ₹'
                              || to_char(v_excess / 100.0, 'FM99,99,99,99,990.00')
                              || ' more than the balance due'
                         ELSE ' paid on an outdated checkout'
                       END,
            'payment_id', v_payment_id,
            'invoice_id', v_po.invoice_id,
            'student_id', v_po.student_id,
            'amount_paise', p_amount_paise,
            'overpaid_paise', v_excess,
            'reason', v_reason,
            'audience', CASE r.role WHEN 'ACCOUNTANT' THEN 'ACCOUNTANT' ELSE 'ADMIN' END),
          'payment_reconciliation:' || v_payment_id::text || ':' || r.user_id::text);
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_record_gateway_payment: reconciliation flag failed for payment %: % (%)',
        v_payment_id, SQLERRM, SQLSTATE;
    END;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'RECORDED',
    'payment_id', v_payment_id,
    'needs_reconciliation', v_reason IS NOT NULL,
    'reason', v_reason,
    'overpaid_paise', v_excess,
    'allocation_activated', v_activated);
END $$;

-- -----------------------------------------------------------------------------
-- fn_start_refund_processing
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_start_refund_processing(p_refund_id uuid)
RETURNS public.refunds LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_r public.refunds; v_uid uuid := auth.uid();
  v_pay_amount bigint; v_pay_provider text; v_others bigint;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_r FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF v_r IS NULL THEN RAISE EXCEPTION 'Refund not found'; END IF;
  IF NOT public.can_manage_refunds(v_uid, v_r.tenant_id, v_r.property_id) THEN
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
    provider_status = CASE WHEN v_r.status = 'FAILED' THEN NULL ELSE provider_status END,
    processing_started_by = v_uid, processing_started_at = now(),
    attempt_count = attempt_count + 1, last_attempt_at = now(),
    failure_reason = NULL, last_error = NULL
  WHERE id = p_refund_id
  RETURNING * INTO v_r;
  RETURN v_r;
END $$;

-- -----------------------------------------------------------------------------
-- fn_record_refund_gateway_result
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_record_refund_gateway_result(
  p_refund_id uuid,
  p_gateway_refund_id text,
  p_gateway_status text,
  p_amount_paise bigint DEFAULT NULL,
  p_error text DEFAULT NULL
) RETURNS public.refunds
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_r public.refunds; v_gateway text;
BEGIN
  IF p_gateway_status NOT IN ('pending', 'processed', 'failed') THEN
    RAISE EXCEPTION 'Unknown gateway refund status %', p_gateway_status;
  END IF;

  SELECT * INTO v_r FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF v_r IS NULL THEN RAISE EXCEPTION 'Refund not found'; END IF;
  -- The gateway that took the payment (easebuzz; razorpay kept for rows recorded before the switch).
  SELECT COALESCE(v_r.provider, p.provider, 'easebuzz') INTO v_gateway
    FROM public.payments p WHERE p.id = v_r.payment_id;
  v_gateway := COALESCE(v_gateway, v_r.provider, 'easebuzz');

  -- Already completed: success is final; anything else is ignored (never un-complete).
  IF v_r.status = 'COMPLETED' THEN
    IF p_gateway_refund_id IS NOT NULL AND v_r.provider_refund_ref IS DISTINCT FROM p_gateway_refund_id THEN
      RAISE EXCEPTION 'Refund % is already completed under a different gateway refund', v_r.refund_number;
    END IF;
    RETURN v_r;
  END IF;
  IF v_r.status NOT IN ('PROCESSING', 'FAILED') THEN
    RAISE EXCEPTION 'Refund is not being processed (status=%)', v_r.status;
  END IF;
  IF p_gateway_refund_id IS NOT NULL AND v_r.provider_refund_ref IS NOT NULL
     AND v_r.provider_refund_ref <> p_gateway_refund_id THEN
    RAISE EXCEPTION 'Refund is already bound to a different gateway refund';
  END IF;

  IF p_gateway_status = 'processed' THEN
    IF p_gateway_refund_id IS NULL THEN
      RAISE EXCEPTION 'A gateway refund id is required to complete a refund';
    END IF;
    IF p_amount_paise IS DISTINCT FROM v_r.amount_paise THEN
      RAISE EXCEPTION 'Gateway refund amount (%) does not match the approved amount (%)', p_amount_paise, v_r.amount_paise;
    END IF;
    UPDATE public.refunds SET
      status = 'COMPLETED', provider = v_gateway, provider_refund_ref = p_gateway_refund_id,
      provider_status = 'processed', completed_at = now(), failure_reason = NULL, last_error = NULL
    WHERE id = p_refund_id RETURNING * INTO v_r;
    PERFORM public.fn_finalize_completed_refund(v_r.id);
    RETURN v_r;
  END IF;

  IF p_gateway_status = 'failed' THEN
    IF v_r.status = 'FAILED' THEN RETURN v_r; END IF;
    UPDATE public.refunds SET
      status = 'FAILED', provider = COALESCE(provider, v_gateway),
      provider_refund_ref = COALESCE(p_gateway_refund_id, provider_refund_ref),
      provider_status = 'failed',
      failure_reason = COALESCE(NULLIF(btrim(p_error), ''), 'The gateway reported the refund as failed'),
      last_error = p_error
    WHERE id = p_refund_id RETURNING * INTO v_r;
    RETURN v_r;
  END IF;

  -- pending / unknown outcome: stay PROCESSING, remember what we know.
  IF v_r.status = 'PROCESSING' THEN
    UPDATE public.refunds SET
      provider = COALESCE(provider, v_gateway),
      provider_refund_ref = COALESCE(p_gateway_refund_id, provider_refund_ref),
      provider_status = CASE WHEN p_gateway_refund_id IS NOT NULL THEN 'pending' ELSE provider_status END,
      last_error = p_error
    WHERE id = p_refund_id RETURNING * INTO v_r;
  END IF;
  RETURN v_r;
END $$;

-- -----------------------------------------------------------------------------
-- fn_complete_refund
-- -----------------------------------------------------------------------------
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
  IF NOT public.can_manage_refunds(v_uid, v_r.tenant_id, v_r.property_id) THEN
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

-- -----------------------------------------------------------------------------
-- fn_payment_capture_health
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_payment_capture_health(p_days integer DEFAULT 7)
RETURNS TABLE (kind text, tenant_id uuid, ref text, status text, detail text, seen_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_since timestamptz := now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 7), 1), 90));
BEGIN
  IF current_user NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT 'WEBHOOK_FAILED'::text, NULL::uuid, w.event_id, w.status,
         concat_ws(': ', w.event_type, left(w.error, 200)), w.received_at
    FROM public.webhook_events w
   WHERE w.provider IN ('easebuzz', 'razorpay') AND w.status = 'FAILED' AND w.received_at >= v_since
   ORDER BY w.received_at DESC
   LIMIT 500;

  RETURN QUERY
  SELECT 'WEBHOOK_STUCK'::text, NULL::uuid, w.event_id, w.status, w.event_type, w.received_at
    FROM public.webhook_events w
   WHERE w.provider IN ('easebuzz', 'razorpay') AND w.status = 'RECEIVED'
     AND w.received_at >= v_since AND w.received_at < now() - interval '15 minutes'
   ORDER BY w.received_at DESC
   LIMIT 500;

  RETURN QUERY
  SELECT 'ORDER_PAID_NO_PAYMENT'::text, po.tenant_id, po.provider_order_ref, po.status,
         'payment_order ' || po.id::text || ', invoice ' || COALESCE(po.invoice_id::text, '-')
           || ', ' || po.amount_paise::text || ' paise',
         po.created_at
    FROM public.payment_orders po
   WHERE po.status = 'PAID' AND po.created_at >= v_since
     AND NOT EXISTS (
       SELECT 1 FROM public.payments p
        WHERE p.student_id = po.student_id
          AND (p.payment_order_id = po.id
               OR (p.provider = po.provider AND p.provider_order_ref = po.provider_order_ref)))
   ORDER BY po.created_at DESC
   LIMIT 500;
END $$;

-- ---------------------------------------------------------------------------
-- trg_payments_stale_payment_orders
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_payments_stale_payment_orders ON public.payments;
CREATE TRIGGER trg_payments_stale_payment_orders
  AFTER INSERT ON public.payments
  FOR EACH ROW
  WHEN (NEW.status = 'CAPTURED' AND NEW.invoice_id IS NOT NULL
        AND (NEW.provider IS NULL OR NEW.provider NOT IN ('easebuzz', 'razorpay')))
  EXECUTE FUNCTION public.fn_payments_cancel_stale_orders();

COMMENT ON FUNCTION public.fn_record_gateway_payment(text, text, text, bigint, text, jsonb) IS
  'Gateway (easebuzz-webhook) capture in one transaction (service role only). Always records the captured '
  'payment (idempotent on provider_payment_ref); flags non-payable invoice / overpayment / stale order for '
  'staff; activates a PENDING_PAYMENT allocation only when the fee-plan invoice was still payable.';

COMMENT ON FUNCTION public.fn_payment_capture_health(integer) IS
  'Service-role monitor: gateway webhook_events FAILED / stuck RECEIVED, and PAID payment_orders with '
  'no payments row. Alert on any row.';
