-- =============================================================================
-- Edge Function support (production audit, 2026-12-09, workstream C). Deploy after 20261208092800.
-- Deploy the Edge Functions of the same change FIRST (razorpay-webhook, send-notification,
-- push-dispatch); every function keeps working against the database before AND after this migration.
--
--   1. fn_record_gateway_payment: one transaction for a Razorpay capture (razorpay-webhook). Locks the
--      invoice and the order, records the payment idempotently (ON CONFLICT on uniq_payments_provider_ref),
--      sets the order PAID, cancels the invoice's other open orders, and activates a PENDING_PAYMENT
--      allocation only when the invoice was still payable. Money that arrives for a VOID / DRAFT /
--      deleted / already settled invoice, more than the outstanding balance, or on a stale / cancelled
--      order is ALWAYS recorded (it was taken) and flagged: payments.metadata.needs_reconciliation,
--      an audit_logs row and an in-app notification to the property's Hostel Admins and Accountants,
--      who refund the excess through the normal maker-checker refund flow.
--   2. Stale checkout guard: open (CREATED / PENDING) payment_orders of an invoice are CANCELLED when a
--      non-gateway payment (cash / manual / simulated) is captured on it, and when the invoice is voided
--      or soft-deleted, so razorpay-create-order never hands the old order back.
--   3. Push priority: PUSH_NOTIFICATION jobs for gate events are claimed before notice broadcasts
--      (fn_claim_background_jobs orders by priority). Separate BEFORE INSERT trigger, so the enqueue
--      trigger body (20261208092000) is not copied here.
--   4. External notification outbox (SMS / WhatsApp / email): fn_dispatch_notification sends the first
--      10 messages of a transaction directly (single sends such as a gate-pass decision stay instant)
--      and queues the rest as NOTIFY_EXTERNAL background_jobs; fn_retry_notification queues retries the
--      same way. send-notification's internal "drain_outbox" mode (pg_cron every minute through
--      fn_invoke_notify_dispatch) sends them at a provider-safe pace and backs off on 429.
--   5. fn_sweep_stuck_notifications: SMS / WhatsApp / email rows stuck PENDING (worker killed mid-send)
--      become FAILED so the existing retry worker picks them up.
--   6. fn_payment_capture_health: service-role monitor for captured money that may be unrecorded
--      (FAILED / stuck razorpay webhook_events, PAID payment_orders without a payments row).
--
-- Money is integer paise. New SQL sets search_path; SECURITY DEFINER only for trigger functions and the
-- cron entry points (not callable by clients); every function revokes PUBLIC / anon / authenticated.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Index: open-order lookups by invoice (create-order reuse, the cancel triggers below)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_payment_orders_invoice ON public.payment_orders (invoice_id)
  WHERE invoice_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 1. fn_record_gateway_payment (service role only; called by razorpay-webhook)
-- -----------------------------------------------------------------------------
-- Returns jsonb:
--   { outcome: 'ORDER_NOT_FOUND' }
--   { outcome: 'RECORDED' | 'DUPLICATE', payment_id, needs_reconciliation, reason, overpaid_paise,
--     allocation_activated }
-- reason: invoice_not_payable | exceeds_balance | stale_order | null.
-- SECURITY INVOKER: the service role already bypasses RLS and owns every privilege needed; the caller
-- check below is defence in depth on top of the EXECUTE grant.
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
  IF p_provider IS DISTINCT FROM 'razorpay' THEN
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
        jsonb_build_object('source', 'razorpay-webhook', 'provider_payment_ref', p_payment_ref)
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

COMMENT ON FUNCTION public.fn_record_gateway_payment(text, text, text, bigint, text, jsonb) IS
  'razorpay-webhook capture in one transaction (service role only). Always records the captured payment '
  '(idempotent on provider_payment_ref); flags non-payable invoice / overpayment / stale order for staff; '
  'activates a PENDING_PAYMENT allocation only when the fee-plan invoice was still payable.';

REVOKE ALL ON FUNCTION public.fn_record_gateway_payment(text, text, text, bigint, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_record_gateway_payment(text, text, text, bigint, text, jsonb)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Stale checkout guard: cancel open payment_orders of an invoice
-- -----------------------------------------------------------------------------
-- A gateway capture cancels the invoice's other open orders itself (section 1). A cash / manual /
-- simulated payment, a void or a soft delete does it here. Razorpay orders cannot be cancelled on the
-- gateway side, so an already-open checkout can still be paid: section 1 then records and flags it.
-- Best effort (RAISE WARNING): this is advisory and must never block recording money.
-- Every cancel (here and in section 1) also retires the order's idempotency_key (suffix
-- ':cancelled:<id>'): payment_orders is UNIQUE (tenant_id, idempotency_key) and create-order's key is
-- invoice + balance + key mode, so if the balance ever returns to a cancelled order's amount (e.g. a
-- partial refund of the cash payment that cancelled it) create-order can open a fresh order instead of
-- failing with 23505.
CREATE OR REPLACE FUNCTION public.fn_payments_cancel_stale_orders()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    UPDATE public.payment_orders
       SET status = 'CANCELLED',
           idempotency_key = idempotency_key || ':cancelled:' || id::text
     WHERE invoice_id = NEW.invoice_id
       AND status IN ('CREATED', 'PENDING');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_payments_cancel_stale_orders: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_payments_cancel_stale_orders() FROM PUBLIC, anon, authenticated;

-- Named to sort after trg_payments_recalc_invoice (AFTER triggers fire in name order), so the invoice
-- row is locked before payment_orders, the same order as fn_record_gateway_payment.
DROP TRIGGER IF EXISTS trg_payments_stale_payment_orders ON public.payments;
CREATE TRIGGER trg_payments_stale_payment_orders
  AFTER INSERT ON public.payments
  FOR EACH ROW
  WHEN (NEW.status = 'CAPTURED' AND NEW.invoice_id IS NOT NULL
        AND NEW.provider IS DISTINCT FROM 'razorpay')
  EXECUTE FUNCTION public.fn_payments_cancel_stale_orders();

CREATE OR REPLACE FUNCTION public.fn_invoices_cancel_open_orders()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  BEGIN
    UPDATE public.payment_orders
       SET status = 'CANCELLED',
           idempotency_key = idempotency_key || ':cancelled:' || id::text
     WHERE invoice_id = NEW.id
       AND status IN ('CREATED', 'PENDING');
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_invoices_cancel_open_orders: % (%)', SQLERRM, SQLSTATE;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_invoices_cancel_open_orders() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_invoices_cancel_open_orders ON public.invoices;
CREATE TRIGGER trg_invoices_cancel_open_orders
  AFTER UPDATE OF status, deleted_at ON public.invoices
  FOR EACH ROW
  WHEN ((NEW.status = 'VOID' AND OLD.status IS DISTINCT FROM 'VOID')
        OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL))
  EXECUTE FUNCTION public.fn_invoices_cancel_open_orders();

-- -----------------------------------------------------------------------------
-- 3. Push priority (gate events ahead of broadcasts)
-- -----------------------------------------------------------------------------
-- 1 = critical gate events (fn_is_critical_notification, 20261208092000); 2 = other gate / late-entry /
-- visitor events; everything else keeps the enqueue default (3). One primary-key lookup per job.
CREATE OR REPLACE FUNCTION public.fn_background_jobs_push_priority()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_event text;
  v_id text := NEW.payload ->> 'notification_id';
BEGIN
  IF v_id IS NULL OR v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN NEW;
  END IF;
  SELECT n.event_type INTO v_event FROM public.notifications n WHERE n.id = v_id::uuid;
  IF v_event IS NULL THEN
    RETURN NEW;
  END IF;
  IF public.fn_is_critical_notification(v_event) THEN
    NEW.priority := LEAST(NEW.priority, 1);
  ELSIF v_event LIKE 'GATE\_%' OR v_event IN ('LATE_ENTRY', 'VISITOR_GATE') THEN
    NEW.priority := LEAST(NEW.priority, 2);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block the enqueue (it would drop the push); keep the default priority.
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_background_jobs_push_priority() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_background_jobs_push_priority ON public.background_jobs;
CREATE TRIGGER trg_background_jobs_push_priority
  BEFORE INSERT ON public.background_jobs
  FOR EACH ROW
  WHEN (NEW.job_type = 'PUSH_NOTIFICATION')
  EXECUTE FUNCTION public.fn_background_jobs_push_priority();

-- -----------------------------------------------------------------------------
-- 4. External notification outbox (NOTIFY_EXTERNAL)
-- -----------------------------------------------------------------------------
-- Job payloads (drained by send-notification { action: "drain_outbox" }):
--   { kind: 'send',  body: <the send-notification request body> }
--   { kind: 'retry', notification_id: uuid }
-- The notification row itself (and its idempotency key) is still created by send-notification, so a
-- job that is replayed never sends twice.

-- Same signature, URL, headers and grants as 20261023093212; only the bulk branch is new.
CREATE OR REPLACE FUNCTION public.fn_dispatch_notification(
  p_channel text,
  p_template_key text,
  p_recipient jsonb,
  p_variables jsonb,
  p_event_type text,
  p_tenant_id uuid,
  p_property_id uuid,
  p_reference_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_internal text;
  v_body jsonb;
  v_n integer;
  v_bucket text;
BEGIN
  v_body := jsonb_build_object(
    'channel', p_channel,
    'templateKey', p_template_key,
    'recipient', p_recipient,
    'variables', COALESCE(p_variables, '{}'::jsonb),
    'eventType', p_event_type,
    'tenantId', p_tenant_id,
    'propertyId', p_property_id,
    'referenceId', p_reference_id
  );

  -- Sends of this transaction so far (transaction-local setting, reset at commit / rollback).
  v_n := COALESCE(NULLIF(current_setting('hostylia.notify_direct_sends', true), ''), '0')::integer + 1;
  PERFORM set_config('hostylia.notify_direct_sends', v_n::text, true);

  IF v_n > 10 THEN
    -- Bulk fan-out (notice broadcast, fee reminders): one Edge call per message would hit provider rate
    -- limits, so the rest of the transaction's messages go through the paced outbox.
    -- Key mirrors send-notification's idempotency key (reference id, else the minute bucket).
    v_bucket := COALESCE(NULLIF(p_reference_id, ''), to_char(date_trunc('minute', now()), 'YYYYMMDDHH24MI'));
    INSERT INTO public.background_jobs (tenant_id, property_id, job_type, payload, priority, max_attempts,
                                        idempotency_key)
    VALUES (p_tenant_id, p_property_id, 'NOTIFY_EXTERNAL',
            jsonb_build_object('kind', 'send', 'body', v_body), 5, 10,
            'send:' || md5(concat_ws('|', p_event_type, p_channel, p_template_key,
                                     COALESCE(p_recipient::text, ''), v_bucket)))
    ON CONFLICT (job_type, idempotency_key) DO NOTHING;
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_internal
  FROM vault.decrypted_secrets
  WHERE name = 'INTERNAL_FUNCTION_SECRET'
  LIMIT 1;

  PERFORM net.http_post(
    url := 'https://umznrrdqduynifpatslb.supabase.co/functions/v1/send-notification',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_vDuiCkZ6_69swy9eH9hk5Q_J8evIefy',
      'x-hostylia-internal', COALESCE(v_internal, '')
    ),
    body := v_body
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_dispatch_notification(text, text, jsonb, jsonb, text, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_dispatch_notification(text, text, jsonb, jsonb, text, uuid, uuid, text)
  TO service_role;

-- Retries (fn_retry_failed_notifications, 20261208092800, leases each row before calling this) go
-- through the same paced worker instead of one unpaced pg_net call each. The key changes every 5
-- minutes, matching that lease; send-notification's retry mode only re-sends a row that is still FAILED,
-- so a second job for the same row is harmless.
CREATE OR REPLACE FUNCTION public.fn_retry_notification(p_notification_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tenant uuid;
  v_property uuid;
  v_attempts integer;
BEGIN
  SELECT n.tenant_id, n.property_id INTO v_tenant, v_property
    FROM public.notifications n WHERE n.id = p_notification_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_attempts
    FROM public.notification_attempts a WHERE a.notification_id = p_notification_id;

  INSERT INTO public.background_jobs (tenant_id, property_id, job_type, payload, priority, max_attempts,
                                      idempotency_key)
  VALUES (v_tenant, v_property, 'NOTIFY_EXTERNAL',
          jsonb_build_object('kind', 'retry', 'notification_id', p_notification_id), 6, 10,
          'retry:' || p_notification_id::text || ':' || v_attempts::text || ':'
            || floor(extract(epoch FROM now()) / 300)::bigint::text)
  ON CONFLICT (job_type, idempotency_key) DO NOTHING;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_retry_notification(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_retry_notification(uuid) TO service_role;

-- pg_cron entry point (every minute): calls send-notification's drain mode only when a job is due.
CREATE OR REPLACE FUNCTION public.fn_invoke_notify_dispatch()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_internal text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
     WHERE job_type = 'NOTIFY_EXTERNAL'
       AND (   (status = 'PENDING' AND run_after <= now())
            OR (status = 'PROCESSING' AND locked_at < now() - public.fn_background_job_lease()))
  ) THEN
    RETURN;
  END IF;

  -- Single flight: a drain can run up to ~110 s (100 s hard deadline + one 10 s provider timeout), so
  -- the next tick could start a second drain with its own pacer and double the per-channel send rate.
  -- A job claimed in the last 2 minutes and not yet finished means a drain is still running. A crashed
  -- drain only delays the next one by 2 minutes; its jobs are re-claimed after the 10-minute lease.
  IF EXISTS (
    SELECT 1 FROM public.background_jobs
     WHERE job_type = 'NOTIFY_EXTERNAL'
       AND status = 'PROCESSING'
       AND locked_at > now() - interval '2 minutes'
  ) THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_internal
    FROM vault.decrypted_secrets
   WHERE name = 'INTERNAL_FUNCTION_SECRET'
   LIMIT 1;

  IF COALESCE(v_internal, '') = '' THEN
    RAISE WARNING 'notify-dispatch skipped: INTERNAL_FUNCTION_SECRET is not in Vault';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := 'https://umznrrdqduynifpatslb.supabase.co/functions/v1/send-notification',
    body := jsonb_build_object('action', 'drain_outbox'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_vDuiCkZ6_69swy9eH9hk5Q_J8evIefy',
      'x-hostylia-internal', v_internal
    ),
    timeout_milliseconds := 150000
  );
END $$;

COMMENT ON FUNCTION public.fn_invoke_notify_dispatch() IS
  'pg_cron entry point (every minute). Calls send-notification {action: drain_outbox} with the Vault '
  'INTERNAL_FUNCTION_SECRET header, only when a NOTIFY_EXTERNAL job is due.';

REVOKE ALL ON FUNCTION public.fn_invoke_notify_dispatch() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Stuck PENDING sweep
-- -----------------------------------------------------------------------------
-- send-notification marks a row PENDING, then delivers. If the worker is killed in between (wall-clock
-- limit, crash), the row stays PENDING forever and the retry worker (FAILED only) never sees it.
-- Rows untouched for 15 minutes become FAILED (due now); their open attempts are closed as TIMEOUT.
-- Bounded: 500 rows per run.
CREATE OR REPLACE FUNCTION public.fn_sweep_stuck_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT COALESCE(array_agg(s.id), '{}') INTO v_ids
    FROM (
      SELECT n.id
        FROM public.notifications n
       WHERE n.status = 'PENDING'
         AND n.channel <> 'IN_APP'
         AND n.scheduled_for < now() - interval '15 minutes'
         AND n.created_at >= now() - interval '48 hours'
         AND n.created_at < now() - interval '15 minutes'
         AND NOT EXISTS (
           SELECT 1 FROM public.notification_attempts a
            WHERE a.notification_id = n.id
              AND a.attempted_at > now() - interval '15 minutes')
       ORDER BY n.scheduled_for
       LIMIT 500
         FOR UPDATE OF n SKIP LOCKED
    ) s;

  IF cardinality(v_ids) = 0 THEN
    RETURN 0;
  END IF;

  UPDATE public.notification_attempts
     SET status = 'FAILED', error_code = 'TIMEOUT',
         error_message = 'Delivery did not finish (worker stopped).', completed_at = now()
   WHERE notification_id = ANY (v_ids)
     AND status = 'STARTED';

  UPDATE public.notifications
     SET status = 'FAILED', scheduled_for = now()
   WHERE id = ANY (v_ids)
     AND status = 'PENDING';

  RETURN cardinality(v_ids);
END $$;

REVOKE ALL ON FUNCTION public.fn_sweep_stuck_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_sweep_stuck_notifications() TO service_role;

-- cron.schedule with an existing job name updates that job, so a re-run is harmless.
SELECT cron.schedule('notify-dispatch', '* * * * *', $cmd$SELECT public.fn_invoke_notify_dispatch();$cmd$);
SELECT cron.schedule('notification-stuck-sweep', '*/10 * * * *',
                     $cmd$SELECT public.fn_sweep_stuck_notifications();$cmd$);

-- -----------------------------------------------------------------------------
-- 6. Payment capture monitor (service role only)
-- -----------------------------------------------------------------------------
-- Captured money that may not be recorded. Run from the SQL editor or an external monitor (service
-- role) and alert on any row:
--   WEBHOOK_FAILED   razorpay webhook_events FAILED (Razorpay stops retrying after about 24 h)
--   WEBHOOK_STUCK    razorpay webhook_events still RECEIVED 15 minutes after arrival (worker died)
--   ORDER_PAID_NO_PAYMENT  payment_orders PAID with no payments row for that order
-- Bounded by p_days (1..90) and 500 rows per kind. Read-only.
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
   WHERE w.provider = 'razorpay' AND w.status = 'FAILED' AND w.received_at >= v_since
   ORDER BY w.received_at DESC
   LIMIT 500;

  RETURN QUERY
  SELECT 'WEBHOOK_STUCK'::text, NULL::uuid, w.event_id, w.status, w.event_type, w.received_at
    FROM public.webhook_events w
   WHERE w.provider = 'razorpay' AND w.status = 'RECEIVED'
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

COMMENT ON FUNCTION public.fn_payment_capture_health(integer) IS
  'Service-role monitor: razorpay webhook_events FAILED / stuck RECEIVED, and PAID payment_orders with '
  'no payments row. Alert on any row.';

REVOKE ALL ON FUNCTION public.fn_payment_capture_health(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_payment_capture_health(integer) TO service_role;
