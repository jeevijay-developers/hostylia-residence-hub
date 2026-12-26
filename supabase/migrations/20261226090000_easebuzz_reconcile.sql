-- Easebuzz: recover payments whose webhook was missed, and keep refunds in step (audit BE-1, BE-2, BE-5,
-- BE-6, BE-8, BE-12).
--
-- DEPLOY ORDER
--   1. this migration, then 20261226090100_refund_processing_permission.sql;
--   2. Edge Functions: easebuzz-reconcile (new), easebuzz-webhook, easebuzz-create-order, easebuzz-refund;
--   3. the web app and the mobile build that call easebuzz-reconcile.
-- Between 1 and 2 the cron job posts to a function that does not exist yet: that is a harmless 404, and no
-- order is claimed by it. The functions also run without this migration (batch mode then answers 503).
--
-- WHAT CHANGES
--   1. payment_orders.gateway_status / gateway_checked_at / next_gateway_check_at: what Easebuzz last said
--      about an order and when to ask again. refunds.gateway_refund_id: Easebuzz's own refund id.
--   2. fn_record_gateway_payment (latest definition: 20261217120000): an activation error no longer rolls
--      back the recorded payment; it is flagged for staff instead. Deleted allocations are ignored. The
--      flag / audit / notification block moved to private.fn_flag_payment_for_review.
--   3. fn_claim_easebuzz_orders / fn_note_payment_order_check / fn_claim_easebuzz_refunds: work list and
--      back-off for the reconcile batch (service role only).
--   4. fn_flag_external_refund: a refund made from the Easebuzz dashboard flags the payment for staff. The
--      invoice is not changed.
--   5. fn_payment_capture_health (latest: 20261217120000) sees more failure cases, and
--      fn_alert_payment_capture_health tells the super admins once per case.
--   6. porders_student_insert is dropped: a row now drives gateway look-ups, and only
--      easebuzz-create-order (service role) creates orders.
--   7. cron: easebuzz-reconcile every 5 minutes (does nothing when nothing is due), payment-capture-alert
--      hourly.
--
-- ENVIRONMENT GUARD: payment_orders.idempotency_key holds the Easebuzz environment the order was made in
-- (inv:<invoice>:balance:<paise>:<env>:<txnid>). The batch passes its own environment and only gets orders
-- of that environment, so orders from before the 2026-12-17 cutover are never looked up with live keys.

-- -----------------------------------------------------------------------------
-- 1. Columns, indexes, private bookkeeping tables
-- -----------------------------------------------------------------------------
ALTER TABLE public.payment_orders
  ADD COLUMN IF NOT EXISTS gateway_status text,
  ADD COLUMN IF NOT EXISTS gateway_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_gateway_check_at timestamptz;
COMMENT ON COLUMN public.payment_orders.gateway_status IS
  'Last status word from the gateway''s status API (easebuzz-reconcile). Never proof of payment.';
COMMENT ON COLUMN public.payment_orders.next_gateway_check_at IS
  'When easebuzz-reconcile asks the gateway again. NULL = never asked; infinity = finished.';

ALTER TABLE public.refunds
  ADD COLUMN IF NOT EXISTS gateway_refund_id text;
COMMENT ON COLUMN public.refunds.gateway_refund_id IS
  'The gateway''s own refund id (provider_refund_ref normally holds OUR merchant_refund_id).';

CREATE INDEX IF NOT EXISTS idx_payment_orders_easebuzz_unpaid
  ON public.payment_orders (created_at)
  WHERE provider = 'easebuzz' AND status IN ('CREATED', 'PENDING', 'CANCELLED');
CREATE INDEX IF NOT EXISTS idx_refunds_easebuzz_processing
  ON public.refunds (created_at)
  WHERE provider = 'easebuzz' AND status = 'PROCESSING';
CREATE INDEX IF NOT EXISTS idx_refunds_gateway_refund_id
  ON public.refunds (gateway_refund_id)
  WHERE gateway_refund_id IS NOT NULL;

-- The policy checked only student_id, so a student or parent could insert any number of orders with any
-- txnid, tenant, amount and ':prod:' key: each one would now be looked up at the gateway, crowd real orders
-- out of the batch and alert the super admins. No client inserts orders (the Edge Function uses the service
-- role); the staff INSERT policy went the same way in 20261209090100.
DROP POLICY IF EXISTS porders_student_insert ON public.payment_orders;

-- Kept outside public.refunds because every update there writes an audit_logs row (trg_refunds_audit).
CREATE TABLE IF NOT EXISTS private.refund_gateway_checks (
  refund_id uuid PRIMARY KEY REFERENCES public.refunds(id) ON DELETE CASCADE,
  next_check_at timestamptz NOT NULL
);
ALTER TABLE private.refund_gateway_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.refund_gateway_checks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.refund_gateway_checks FROM PUBLIC, anon, authenticated, service_role;

-- Which health rows were already reported. A dismissed notification is deleted, so the notifications
-- table itself cannot remember this.
CREATE TABLE IF NOT EXISTS private.payment_health_alerts (
  kind text NOT NULL,
  ref text NOT NULL,
  alerted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);
ALTER TABLE private.payment_health_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.payment_health_alerts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.payment_health_alerts FROM PUBLIC, anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. Staff flag for a recorded payment: audit row + in-app notification
-- -----------------------------------------------------------------------------
-- The block that fn_record_gateway_payment carried inline, now shared with fn_flag_external_refund. The
-- caller sets payments.metadata. Best effort: a problem here must never undo the recorded payment.
-- p_key is the notification idempotency prefix (one row per key and recipient).
CREATE OR REPLACE FUNCTION private.fn_flag_payment_for_review(
  p_payment_id uuid,
  p_reason text,
  p_source text,
  p_details jsonb,
  p_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pay public.payments;
  v_amount text;
  v_excess bigint := COALESCE((p_details ->> 'overpaid_paise')::bigint, 0);
  v_title text := 'Online payment needs review';
  v_body text;
  r record;
BEGIN
  SELECT * INTO v_pay FROM public.payments WHERE id = p_payment_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_amount := '₹' || to_char(v_pay.amount_paise / 100.0, 'FM99,99,99,99,990.00');
  v_body := CASE p_reason
    WHEN 'invoice_not_payable' THEN v_amount || ' paid on an invoice that is not open'
    WHEN 'exceeds_balance' THEN v_amount || ' paid; ₹'
      || to_char(v_excess / 100.0, 'FM99,99,99,99,990.00') || ' more than the balance due'
    WHEN 'activation_failed' THEN v_amount
      || ' was received and recorded, but the stay was not activated. Check the bed and the allocation.'
    WHEN 'refunded_outside_app' THEN '₹'
      || to_char(COALESCE((p_details ->> 'refund_amount_paise')::bigint, 0) / 100.0, 'FM99,99,99,99,990.00')
      || ' of this payment was refunded from the Easebuzz dashboard. The invoice was not changed.'
    ELSE v_amount || ' paid on an outdated checkout'
  END;
  IF p_reason = 'activation_failed' THEN
    v_title := 'Payment received, stay not activated';
  ELSIF p_reason = 'refunded_outside_app' THEN
    v_title := 'Payment refunded outside Hostylia';
  END IF;

  INSERT INTO public.audit_logs (
    tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data, metadata
  ) VALUES (
    v_pay.tenant_id, v_pay.property_id, NULL, 'PAYMENT_NEEDS_RECONCILIATION', 'payments', v_pay.id,
    jsonb_build_object('reason', p_reason, 'amount_paise', v_pay.amount_paise, 'invoice_id', v_pay.invoice_id)
      || COALESCE(p_details, '{}'::jsonb),
    jsonb_build_object('source', p_source, 'provider_payment_ref', v_pay.provider_payment_ref)
  );

  FOR r IN
    SELECT DISTINCT ON (ra.user_id) ra.user_id, ra.role
      FROM public.role_assignments ra
     WHERE ra.tenant_id = v_pay.tenant_id
       AND ra.role IN ('HOSTEL_ADMIN', 'ACCOUNTANT')
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = v_pay.property_id)
       AND ra.user_id IS NOT NULL
       AND public.fn_profile_is_reachable(ra.user_id)
     ORDER BY ra.user_id, CASE ra.role WHEN 'HOSTEL_ADMIN' THEN 0 ELSE 1 END
  LOOP
    PERFORM public.fn_enqueue_in_app_notification(
      v_pay.tenant_id, v_pay.property_id, r.user_id,
      'PAYMENT_NEEDS_RECONCILIATION',
      CASE r.role WHEN 'ACCOUNTANT' THEN 'payment_reconciliation_accountant'
                  ELSE 'payment_reconciliation_admin' END,
      jsonb_build_object(
        'title', v_title,
        'body', v_body,
        'payment_id', v_pay.id,
        'invoice_id', v_pay.invoice_id,
        'student_id', v_pay.student_id,
        'amount_paise', v_pay.amount_paise,
        'overpaid_paise', v_excess,
        'reason', p_reason,
        'audience', CASE r.role WHEN 'ACCOUNTANT' THEN 'ACCOUNTANT' ELSE 'ADMIN' END),
      p_key || ':' || r.user_id::text);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'fn_flag_payment_for_review: flag % failed for payment %: % (%)',
    p_reason, p_payment_id, SQLERRM, SQLSTATE;
END $$;

REVOKE ALL ON FUNCTION private.fn_flag_payment_for_review(uuid, text, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.fn_flag_payment_for_review(uuid, text, text, jsonb, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. fn_record_gateway_payment (same signature, owner and grants)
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
  v_activation_error text;
  v_source text := COALESCE(NULLIF(p_payload ->> 'recorded_via', ''), p_provider || '-webhook');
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
         AND a.deleted_at IS NULL
       ORDER BY a.created_at DESC
       LIMIT 1;
      IF v_alloc IS NOT NULL THEN
        -- Never let an activation error fail the event: the payment itself is already recorded.
        BEGIN
          PERFORM public.activate_allocation(v_alloc);
          v_activated := true;
        EXCEPTION WHEN OTHERS THEN
          v_activation_error := left(SQLERRM || ' (' || SQLSTATE || ')', 500);
        END;
        IF v_activated AND v_existing.metadata ->> 'reconciliation_reason' = 'activation_failed' THEN
          -- An earlier attempt failed and staff were told; it has now worked, so clear the flag.
          UPDATE public.payments
             SET metadata = metadata || jsonb_build_object('needs_reconciliation', false)
           WHERE id = v_existing.id
          RETURNING * INTO v_existing;
        ELSIF v_activation_error IS NOT NULL AND NOT (v_existing.metadata ? 'activation_error') THEN
          UPDATE public.payments
             SET metadata = metadata || jsonb_build_object(
                   'needs_reconciliation', true,
                   'reconciliation_reason',
                     COALESCE(metadata ->> 'reconciliation_reason', 'activation_failed'),
                   'activation_error', v_activation_error)
           WHERE id = v_existing.id
          RETURNING * INTO v_existing;
          PERFORM private.fn_flag_payment_for_review(
            v_existing.id, 'activation_failed', v_source,
            jsonb_build_object('activation_error', v_activation_error, 'allocation_id', v_alloc),
            'payment_activation:' || v_existing.id::text);
        END IF;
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
  -- It runs in its own subtransaction: captured money must stay recorded even when the bed or the stay
  -- is in a state that refuses activation.
  IF v_eligible AND v_inv.fee_plan_id IS NOT NULL THEN
    SELECT a.id INTO v_alloc
      FROM public.allocations a
     WHERE a.student_id = v_po.student_id AND a.status = 'PENDING_PAYMENT'
       AND a.deleted_at IS NULL
     ORDER BY a.created_at DESC
     LIMIT 1;
    IF v_alloc IS NOT NULL THEN
      BEGIN
        PERFORM public.activate_allocation(v_alloc);
        v_activated := true;
      EXCEPTION WHEN OTHERS THEN
        v_activation_error := left(SQLERRM || ' (' || SQLSTATE || ')', 500);
      END;
    END IF;
  END IF;

  -- Flag for staff (both calls are best effort and can never undo the recorded payment).
  IF v_reason IS NOT NULL THEN
    PERFORM private.fn_flag_payment_for_review(
      v_payment_id, v_reason, v_source,
      jsonb_build_object(
        'overpaid_paise', v_excess, 'balance_before_paise', v_balance_before,
        'invoice_status', v_inv.status, 'payment_order_id', v_po.id, 'order_status', v_po.status),
      'payment_reconciliation:' || v_payment_id::text);
  END IF;
  IF v_activation_error IS NOT NULL THEN
    UPDATE public.payments
       SET metadata = metadata || jsonb_build_object(
             'needs_reconciliation', true,
             'reconciliation_reason', COALESCE(v_reason, 'activation_failed'),
             'activation_error', v_activation_error)
     WHERE id = v_payment_id;
    PERFORM private.fn_flag_payment_for_review(
      v_payment_id, 'activation_failed', v_source,
      jsonb_build_object('activation_error', v_activation_error, 'allocation_id', v_alloc,
                         'payment_order_id', v_po.id),
      'payment_activation:' || v_payment_id::text);
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'RECORDED',
    'payment_id', v_payment_id,
    'needs_reconciliation', v_reason IS NOT NULL OR v_activation_error IS NOT NULL,
    'reason', COALESCE(v_reason, CASE WHEN v_activation_error IS NOT NULL THEN 'activation_failed' END),
    'overpaid_paise', v_excess,
    'allocation_activated', v_activated);
END $$;

COMMENT ON FUNCTION public.fn_record_gateway_payment(text, text, text, bigint, text, jsonb) IS
  'Gateway capture in one transaction (service role only; easebuzz-webhook, easebuzz-reconcile and '
  'easebuzz-create-order). Always records the captured payment (idempotent on provider_payment_ref); flags '
  'non-payable invoice / overpayment / stale order / failed activation for staff; activates a '
  'PENDING_PAYMENT allocation only when the fee-plan invoice was still payable.';

-- -----------------------------------------------------------------------------
-- 4. Reconcile work list: payment orders
-- -----------------------------------------------------------------------------
-- An order is due when it is unpaid, 5 minutes to 30 days old, and its next check has come. CANCELLED
-- orders are included: a sibling order is cancelled only in our database, so its checkout can still be
-- paid. Claiming pushes the next check 10 minutes out, so two runs never take the same order and an order
-- whose lookup failed is simply tried again later. Orders with the same due time come in random order: a
-- run stops after a few failed lookups, so a fixed order would let the same unreadable orders end every run.
CREATE OR REPLACE FUNCTION public.fn_claim_easebuzz_orders(p_env text, p_limit integer DEFAULT 40)
RETURNS TABLE (id uuid, provider_order_ref text, status text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF p_env IS NULL OR p_env NOT IN ('test', 'prod') THEN
    RAISE EXCEPTION 'Unknown gateway environment.' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  UPDATE public.payment_orders po
     SET next_gateway_check_at = now() + interval '10 minutes'
    FROM (
      SELECT o.id
        FROM public.payment_orders o
       WHERE o.provider = 'easebuzz'
         AND o.status IN ('CREATED', 'PENDING', 'CANCELLED')
         AND o.created_at > now() - interval '30 days'
         AND o.created_at < now() - interval '5 minutes'
         AND (o.next_gateway_check_at IS NULL OR o.next_gateway_check_at <= now())
         AND position(':' || p_env || ':' IN o.idempotency_key) > 0
       ORDER BY o.next_gateway_check_at NULLS FIRST, random()
       LIMIT LEAST(GREATEST(COALESCE(p_limit, 40), 1), 100)
         FOR UPDATE SKIP LOCKED
    ) due
   WHERE po.id = due.id
  RETURNING po.id, po.provider_order_ref, po.status, po.created_at;
END $$;

REVOKE ALL ON FUNCTION public.fn_claim_easebuzz_orders(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_easebuzz_orders(text, integer) TO service_role;

-- Records what the gateway said about an unpaid order and plans the next check. p_not_paid = the answer
-- definitely means "not paid" (never opened, abandoned, failed, cancelled, unknown to the gateway).
-- An order is retired only by such an answer given 72 hours or more after it was created, long after its
-- checkout can be used: a capture on a retired order is still recorded, but flagged as 'stale_order'.
-- Anything still unclear after 14 days stops being asked and stays open for staff (health monitor).
CREATE OR REPLACE FUNCTION public.fn_note_payment_order_check(
  p_order_id uuid,
  p_gateway_status text,
  p_not_paid boolean
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
BEGIN
  UPDATE public.payment_orders po
     SET gateway_status = left(p_gateway_status, 60),
         gateway_checked_at = now(),
         status = CASE
           WHEN p_not_paid IS TRUE AND po.status IN ('CREATED', 'PENDING')
                AND po.created_at <= now() - interval '72 hours' THEN 'EXPIRED'
           ELSE po.status
         END,
         next_gateway_check_at = CASE
           WHEN p_not_paid IS TRUE AND po.created_at <= now() - interval '72 hours' THEN 'infinity'::timestamptz
           WHEN po.created_at <= now() - interval '14 days' THEN 'infinity'::timestamptz
           WHEN po.created_at > now() - interval '1 hour' THEN now() + interval '10 minutes'
           WHEN po.created_at > now() - interval '6 hours' THEN now() + interval '30 minutes'
           WHEN po.created_at > now() - interval '24 hours' THEN now() + interval '3 hours'
           ELSE now() + interval '12 hours'
         END
   WHERE po.id = p_order_id AND po.provider = 'easebuzz' AND po.status <> 'PAID'
  RETURNING po.status INTO v_status;
  RETURN v_status;
END $$;

REVOKE ALL ON FUNCTION public.fn_note_payment_order_check(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_note_payment_order_check(uuid, text, boolean) TO service_role;

-- -----------------------------------------------------------------------------
-- 5. Reconcile work list: refunds in PROCESSING
-- -----------------------------------------------------------------------------
-- Hourly for the first three days after the last attempt, then every 6 hours. Only refunds that already
-- have a gateway reference: without one we do not know that a gateway refund exists, and staff use Retry.
CREATE OR REPLACE FUNCTION public.fn_claim_easebuzz_refunds(p_env text, p_limit integer DEFAULT 20)
RETURNS TABLE (id uuid, easebuzz_id text, provider_refund_ref text, gateway_refund_id text, provider_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF p_env IS NULL OR p_env NOT IN ('test', 'prod') THEN
    RAISE EXCEPTION 'Unknown gateway environment.' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT r.id, p.provider_payment_ref, r.provider_refund_ref, r.gateway_refund_id, r.provider_status,
           COALESCE(r.last_attempt_at, r.processing_started_at, r.updated_at) AS started_at
      FROM public.refunds r
      JOIN public.payments p ON p.id = r.payment_id
      JOIN public.payment_orders po ON po.id = p.payment_order_id
      LEFT JOIN private.refund_gateway_checks c ON c.refund_id = r.id
     WHERE r.status = 'PROCESSING' AND r.provider = 'easebuzz' AND r.provider_refund_ref IS NOT NULL
       AND p.provider = 'easebuzz' AND p.provider_payment_ref IS NOT NULL
       AND position(':' || p_env || ':' IN po.idempotency_key) > 0
       AND COALESCE(c.next_check_at,
                    COALESCE(r.last_attempt_at, r.processing_started_at, r.updated_at) + interval '1 hour') <= now()
     ORDER BY c.next_check_at NULLS FIRST, r.created_at
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
       FOR UPDATE OF r SKIP LOCKED
  ), planned AS (
    INSERT INTO private.refund_gateway_checks AS c (refund_id, next_check_at)
    SELECT d.id, now() + CASE WHEN d.started_at > now() - interval '3 days' THEN interval '1 hour'
                              ELSE interval '6 hours' END
      FROM due d
    ON CONFLICT (refund_id) DO UPDATE SET next_check_at = EXCLUDED.next_check_at
    RETURNING c.refund_id
  )
  SELECT d.id, d.provider_payment_ref, d.provider_refund_ref, d.gateway_refund_id, d.provider_status
    FROM due d JOIN planned pl ON pl.refund_id = d.id;
END $$;

REVOKE ALL ON FUNCTION public.fn_claim_easebuzz_refunds(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_easebuzz_refunds(text, integer) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. A refund made from the Easebuzz dashboard
-- -----------------------------------------------------------------------------
-- Called after Easebuzz's refund status API listed a refund of this payment that is not ours. Returns true
-- the first time a gateway refund id is seen. The invoice is left alone: staff decide how to book it.
CREATE OR REPLACE FUNCTION public.fn_flag_external_refund(
  p_payment_id uuid,
  p_gateway_refund_id text,
  p_amount_paise bigint,
  p_gateway_status text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_meta jsonb;
  v_ref text := NULLIF(btrim(COALESCE(p_gateway_refund_id, '')), '');
BEGIN
  IF current_user NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_ref IS NULL THEN
    RAISE EXCEPTION 'A gateway refund id is required.' USING ERRCODE = '22023';
  END IF;

  SELECT p.metadata INTO v_meta
    FROM public.payments p
   WHERE p.id = p_payment_id AND p.provider = 'easebuzz'
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF COALESCE(v_meta -> 'external_refunds', '[]'::jsonb)
       @> jsonb_build_array(jsonb_build_object('gateway_refund_id', v_ref)) THEN
    RETURN false;
  END IF;

  UPDATE public.payments
     SET metadata = v_meta || jsonb_build_object(
           'needs_reconciliation', true,
           'reconciliation_reason', 'refunded_outside_app',
           'external_refunds', COALESCE(v_meta -> 'external_refunds', '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
                  'gateway_refund_id', v_ref, 'amount_paise', p_amount_paise,
                  'gateway_status', p_gateway_status, 'seen_at', now())))
   WHERE id = p_payment_id;

  PERFORM private.fn_flag_payment_for_review(
    p_payment_id, 'refunded_outside_app', 'easebuzz-webhook',
    jsonb_build_object('gateway_refund_id', v_ref, 'refund_amount_paise', p_amount_paise,
                       'gateway_status', p_gateway_status),
    'external_refund:' || p_payment_id::text || ':' || v_ref);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.fn_flag_external_refund(uuid, text, bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_flag_external_refund(uuid, text, bigint, text) TO service_role;

-- -----------------------------------------------------------------------------
-- 7. fn_payment_capture_health (same signature, owner and grants)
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
     -- A refund notification may arrive before the refund is visible in Easebuzz's status API; it is
     -- redelivered and the reconcile job re-reads it, so give it two hours.
     AND (w.event_id NOT LIKE 'refund:%' OR w.received_at < now() - interval '2 hours')
     AND NOT EXISTS (SELECT 1 FROM public.payments p
                      WHERE p.provider = w.provider AND p.provider_payment_ref = split_part(w.event_id, ':', 1))
     AND NOT EXISTS (SELECT 1 FROM public.refunds r
                      WHERE w.event_id LIKE 'refund:%' AND r.provider = w.provider
                        AND split_part(w.event_id, ':', 2) IN (r.provider_refund_ref, r.gateway_refund_id)
                        AND r.status IN ('COMPLETED', 'FAILED'))
   ORDER BY w.received_at DESC
   LIMIT 500;

  RETURN QUERY
  SELECT 'WEBHOOK_STUCK'::text, NULL::uuid, w.event_id, w.status, w.event_type, w.received_at
    FROM public.webhook_events w
   WHERE w.provider IN ('easebuzz', 'razorpay') AND w.status = 'RECEIVED'
     AND w.received_at >= v_since AND w.received_at < now() - interval '15 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.payments p
                      WHERE p.provider = w.provider AND p.provider_payment_ref = split_part(w.event_id, ':', 1))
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

  -- A verified 'success' webhook that was not recorded (its txnid is not one of our orders).
  RETURN QUERY
  SELECT 'SUCCESS_SKIPPED'::text, NULL::uuid, w.event_id, w.status, left(w.error, 200), w.received_at
    FROM public.webhook_events w
   WHERE w.provider = 'easebuzz' AND w.event_type = 'transaction.success' AND w.status = 'SKIPPED'
     AND w.received_at >= v_since
   ORDER BY w.received_at DESC
   LIMIT 500;

  -- Easebuzz's status API says paid, but we could not verify or record it.
  RETURN QUERY
  SELECT 'ORDER_SUCCESS_NOT_RECORDED'::text, po.tenant_id, po.provider_order_ref, po.status,
         po.gateway_status || ', payment_order ' || po.id::text || ', ' || po.amount_paise::text || ' paise',
         po.gateway_checked_at
    FROM public.payment_orders po
   WHERE po.provider = 'easebuzz' AND po.status <> 'PAID'
     AND po.gateway_status IN ('success_unverified', 'success_not_recorded')
     AND po.gateway_checked_at >= v_since
   ORDER BY po.gateway_checked_at DESC
   LIMIT 500;

  -- Open live orders the reconcile job is not looking after: never checked 30 minutes after creation,
  -- not checked for longer than its slowest back-off, or still in flight at the bank after a day. An
  -- abandoned checkout is NOT reported; the job checks it and retires it after 72 hours.
  RETURN QUERY
  SELECT 'ORDER_PENDING_STALE'::text, po.tenant_id, po.provider_order_ref, po.status,
         'gateway ' || COALESCE(po.gateway_status, 'never checked') || ', payment_order ' || po.id::text
           || ', ' || po.amount_paise::text || ' paise',
         po.created_at
    FROM public.payment_orders po
   WHERE po.provider = 'easebuzz' AND po.status IN ('CREATED', 'PENDING')
     AND position(':prod:' IN po.idempotency_key) > 0
     AND po.created_at >= v_since AND po.created_at < now() - interval '30 minutes'
     AND (po.gateway_checked_at IS NULL
          OR po.gateway_checked_at < now() - interval '26 hours'
          OR (po.gateway_status IN ('pending', 'initiated') AND po.created_at < now() - interval '24 hours'))
   ORDER BY po.created_at DESC
   LIMIT 500;

  -- Recorded by the reconcile job while no webhook event ever arrived: the webhook URL was cleared, or
  -- its signature check fails (wrong salt; such calls are refused before any row is written).
  RETURN QUERY
  SELECT 'PAYMENT_WITHOUT_WEBHOOK'::text, p.tenant_id, p.provider_payment_ref, p.status,
         'recorded via ' || (p.metadata ->> 'recorded_via') || ', payment ' || p.id::text, p.created_at
    FROM public.payments p
   WHERE p.provider = 'easebuzz' AND p.metadata ->> 'recorded_via' IS NOT NULL
     AND p.metadata ->> 'recorded_via' <> 'easebuzz-webhook'
     AND p.created_at >= v_since AND p.created_at < now() - interval '30 minutes'
     AND NOT EXISTS (SELECT 1 FROM public.webhook_events w
                      WHERE w.provider = 'easebuzz'
                        AND w.event_id = p.provider_payment_ref || ':transaction.success')
   ORDER BY p.created_at DESC
   LIMIT 500;
END $$;

COMMENT ON FUNCTION public.fn_payment_capture_health(integer) IS
  'Service-role monitor: gateway webhook_events FAILED / stuck RECEIVED (unless the payment was recorded '
  'anyway), verified successes that were SKIPPED, PAID orders with no payments row, orders the gateway calls '
  'paid but we could not record, live orders the reconcile job is not looking after, and payments that never '
  'got a webhook. fn_alert_payment_capture_health reports the rows to super admins.';

-- Hourly: one in-app notification per new health row and super admin, at most 20 rows per run.
CREATE OR REPLACE FUNCTION public.fn_alert_payment_capture_health()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  h record;
  a record;
  v_tenant uuid;
  v_sent boolean;
  v_count integer := 0;
BEGIN
  FOR h IN
    SELECT x.kind, x.tenant_id, x.ref, x.detail, x.seen_at
      FROM public.fn_payment_capture_health(3) x
     WHERE NOT EXISTS (SELECT 1 FROM private.payment_health_alerts d WHERE d.kind = x.kind AND d.ref = x.ref)
     ORDER BY x.seen_at
     LIMIT 20
  LOOP
    -- notifications.tenant_id is NOT NULL, but a webhook event has no tenant: use the tenant of the order
    -- it names, else the oldest tenant. Only the recipient can read the row.
    v_tenant := COALESCE(
      h.tenant_id,
      (SELECT po.tenant_id
         FROM public.webhook_events w
         JOIN public.payment_orders po
           ON po.provider = w.provider AND po.provider_order_ref = w.payload ->> 'txnid'
        WHERE w.event_id = h.ref
        LIMIT 1),
      (SELECT t.id FROM public.tenants t ORDER BY t.created_at LIMIT 1));
    CONTINUE WHEN v_tenant IS NULL;

    v_sent := false;
    FOR a IN
      SELECT pra.user_id
        FROM public.platform_role_assignments pra
       WHERE pra.role = 'SUPER_ADMIN'::public.app_role AND pra.is_active = true
         AND public.fn_profile_is_reachable(pra.user_id)
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        v_tenant, NULL, a.user_id, 'PAYMENT_CAPTURE_ALERT', 'payment_capture_alert_super_admin',
        jsonb_build_object(
          'title', 'Online payment needs checking',
          'body', CASE h.kind
            WHEN 'WEBHOOK_FAILED' THEN 'A payment gateway event could not be processed'
            WHEN 'WEBHOOK_STUCK' THEN 'A payment gateway event was received but never finished'
            WHEN 'ORDER_PAID_NO_PAYMENT' THEN 'An order is marked paid but has no payment'
            WHEN 'SUCCESS_SKIPPED' THEN 'Easebuzz reported a payment for an unknown order'
            WHEN 'ORDER_SUCCESS_NOT_RECORDED' THEN 'Easebuzz reports a payment that could not be recorded'
            WHEN 'ORDER_PENDING_STALE' THEN 'An open order is not being checked with Easebuzz'
            WHEN 'PAYMENT_WITHOUT_WEBHOOK' THEN 'A payment arrived without its webhook. Check the webhook URL and salt'
            ELSE h.kind
          END || ' (' || h.ref || ').',
          'kind', h.kind, 'ref', h.ref, 'detail', h.detail),
        'payment_capture_alert:' || h.kind || ':' || h.ref || ':' || a.user_id::text);
      v_sent := true;
    END LOOP;

    IF v_sent THEN
      INSERT INTO private.payment_health_alerts (kind, ref) VALUES (h.kind, h.ref)
      ON CONFLICT (kind, ref) DO NOTHING;
      v_count := v_count + 1;
    ELSE
      RAISE WARNING 'payment capture health: % % (no super admin to notify)', h.kind, h.ref;
    END IF;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.fn_alert_payment_capture_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_alert_payment_capture_health() TO service_role;

-- -----------------------------------------------------------------------------
-- 8. Scheduling (pg_cron -> pg_net -> easebuzz-reconcile), fn_invoke_push_dispatch pattern
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_invoke_easebuzz_reconcile()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_internal text;
BEGIN
  -- Idle runs cost nothing: only call the Edge Function when a live order or refund is due. The URL below
  -- is the production project, so only ':prod:' orders count; old test orders would otherwise look due
  -- forever. Same conditions as fn_claim_easebuzz_orders / fn_claim_easebuzz_refunds.
  IF NOT EXISTS (
    SELECT 1 FROM public.payment_orders o
     WHERE o.provider = 'easebuzz'
       AND o.status IN ('CREATED', 'PENDING', 'CANCELLED')
       AND o.created_at > now() - interval '30 days'
       AND o.created_at < now() - interval '5 minutes'
       AND (o.next_gateway_check_at IS NULL OR o.next_gateway_check_at <= now())
       AND position(':prod:' IN o.idempotency_key) > 0
  ) AND NOT EXISTS (
    SELECT 1
      FROM public.refunds r
      JOIN public.payments p ON p.id = r.payment_id
      JOIN public.payment_orders po ON po.id = p.payment_order_id
      LEFT JOIN private.refund_gateway_checks c ON c.refund_id = r.id
     WHERE r.status = 'PROCESSING' AND r.provider = 'easebuzz' AND r.provider_refund_ref IS NOT NULL
       AND p.provider = 'easebuzz' AND p.provider_payment_ref IS NOT NULL
       AND position(':prod:' IN po.idempotency_key) > 0
       AND COALESCE(c.next_check_at,
                    COALESCE(r.last_attempt_at, r.processing_started_at, r.updated_at) + interval '1 hour') <= now()
  ) THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_internal
    FROM vault.decrypted_secrets
   WHERE name = 'INTERNAL_FUNCTION_SECRET'
   LIMIT 1;

  IF COALESCE(v_internal, '') = '' THEN
    RAISE WARNING 'easebuzz-reconcile skipped: INTERNAL_FUNCTION_SECRET is not in Vault';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := 'https://umznrrdqduynifpatslb.supabase.co/functions/v1/easebuzz-reconcile',
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_vDuiCkZ6_69swy9eH9hk5Q_J8evIefy',
      'x-hostylia-internal', v_internal
    ),
    timeout_milliseconds := 120000
  );
END $$;

COMMENT ON FUNCTION public.fn_invoke_easebuzz_reconcile() IS
  'pg_cron entry point (every 5 minutes). Calls easebuzz-reconcile (batch mode) with the Vault '
  'INTERNAL_FUNCTION_SECRET header, only when a live Easebuzz order or refund is due for a check.';

REVOKE ALL ON FUNCTION public.fn_invoke_easebuzz_reconcile() FROM PUBLIC, anon, authenticated;

-- cron.schedule with an existing job name updates that job, so a re-run is harmless.
SELECT cron.schedule('easebuzz-reconcile', '*/5 * * * *', $cmd$SELECT public.fn_invoke_easebuzz_reconcile();$cmd$);
SELECT cron.schedule('payment-capture-alert', '17 * * * *', $cmd$SELECT public.fn_alert_payment_capture_health();$cmd$);
