-- =============================================================================
-- Easebuzz reconcile, capture health and refund processing permission
-- (migrations 20261226090000_easebuzz_reconcile.sql and 20261226090100_refund_processing_permission.sql)
--
-- Same harness style as rls_tests.sql. Every section is BEGIN ... ROLLBACK.
-- Prereqs:  supabase db reset   (migrations + seed.sql)
-- Run:      psql -v ON_ERROR_STOP=1 -f supabase/tests/easebuzz_reconcile_tests.sql
--
-- Fixtures (seed.sql): tenant A 1111..1111, property A1 1111..a001, invoice e04 (student 0004, alloc a4,
--   ISSUED, fee plan), invoice e02 (student 0002), super admin ..001, admin_A ..010, warden_A ..011,
--   accountant_A ..013, student 01 ..020.
-- =============================================================================

\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION pg_temp.assume(_uid uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', _uid, 'role', 'authenticated')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assume_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_text(_actual text, _expected text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF _actual IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'ASSERT FAIL [%]: expected %, got %', _label, _expected, _actual;
  END IF;
  RAISE NOTICE 'OK  [%] = %', _label, _actual;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_eq(_actual bigint, _expected bigint, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.assert_text(_actual::text, _expected::text, _label);
END $$;

CREATE OR REPLACE FUNCTION pg_temp.assert_error(_sql text, _like text, _label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE _like THEN
      RAISE EXCEPTION 'ASSERT FAIL [%]: unexpected error %: %', _label, SQLSTATE, SQLERRM;
    END IF;
    RAISE NOTICE 'OK  [%] rejected: %', _label, SQLERRM;
    RETURN;
  END;
  RAISE EXCEPTION 'ASSERT FAIL [%]: statement succeeded but should have failed', _label;
END $$;

-- One Easebuzz order for an invoice, of the given age and environment.
CREATE OR REPLACE FUNCTION pg_temp.eb_order(
  _ref text, _age interval, _status text DEFAULT 'PENDING', _env text DEFAULT 'prod',
  _invoice uuid DEFAULT '11111111-1111-1111-1111-111111110e04'
) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.payment_orders (tenant_id, property_id, student_id, invoice_id, created_by_user_id,
                                     provider, provider_order_ref, amount_paise, status, idempotency_key,
                                     created_at)
  SELECT i.tenant_id, i.property_id, i.student_id, i.id, '00000000-0000-0000-0000-000000000010',
         'easebuzz', _ref, i.balance_paise, _status,
         'inv:' || i.id || ':balance:' || i.balance_paise || ':' || _env || ':' || _ref, now() - _age
    FROM public.invoices i WHERE i.id = _invoice
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- A raw order insert for the signed-in student's own record (caller's rights).
CREATE OR REPLACE FUNCTION pg_temp.eb_order_raw() RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.payment_orders (tenant_id, property_id, student_id, created_by_user_id, provider,
                                     provider_order_ref, amount_paise, status, idempotency_key)
  SELECT s.tenant_id, s.property_id, s.id, auth.uid(), 'easebuzz', 'EB-PLANTED', 100, 'PENDING', 'x:prod:x'
    FROM public.students s WHERE s.profile_id = auth.uid()
$$;

-- Full payment of an order as the service role. Returns the function's jsonb.
CREATE OR REPLACE FUNCTION pg_temp.eb_record(_ref text, _pay text, _via text DEFAULT 'easebuzz-reconcile')
RETURNS jsonb
LANGUAGE sql AS $$
  SELECT public.fn_record_gateway_payment('easebuzz', _ref, _pay,
    (SELECT amount_paise FROM public.payment_orders WHERE provider_order_ref = _ref), 'UPI',
    jsonb_build_object('recorded_via', _via))
$$;

-- -----------------------------------------------------------------------------
-- E1. A failing activation keeps the payment, flags it once, and a later success clears the flag
-- -----------------------------------------------------------------------------
BEGIN;
UPDATE public.allocations SET status = 'PENDING_PAYMENT' WHERE id = '11111111-1111-1111-1111-1111111100a4';
SELECT pg_temp.eb_order('EB-E1', interval '10 minutes');
CREATE FUNCTION pg_temp.refuse() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'bed refused'; END $$;
CREATE TRIGGER t_refuse BEFORE UPDATE ON public.allocations FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse();

SELECT pg_temp.assume_service();
CREATE TEMP TABLE e1 ON COMMIT DROP AS SELECT pg_temp.eb_record('EB-E1', 'EBPAY-E1') AS r;
SELECT pg_temp.assert_text((SELECT concat_ws('|', r ->> 'outcome', r ->> 'needs_reconciliation', r ->> 'reason',
  r ->> 'allocation_activated') FROM e1), 'RECORDED|true|activation_failed|false',
  'E1: activation error does not lose the payment');
SELECT pg_temp.assert_text((SELECT pg_temp.eb_record('EB-E1', 'EBPAY-E1') ->> 'outcome'), 'DUPLICATE',
  'E1: redelivery is a DUPLICATE');
RESET ROLE;
SELECT pg_temp.assert_text((SELECT status || '|' || balance_paise FROM public.invoices
  WHERE id = '11111111-1111-1111-1111-111111110e04'), 'PAID|0', 'E1: invoice settled');
SELECT pg_temp.assert_text((SELECT status FROM public.payment_orders WHERE provider_order_ref = 'EB-E1'), 'PAID',
  'E1: order PAID');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.payments WHERE provider_payment_ref = 'EBPAY-E1'
  AND metadata ->> 'activation_error' LIKE '%bed refused%' AND metadata ->> 'recorded_via' = 'easebuzz-reconcile'), 1,
  'E1: error and origin kept on the payment');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.audit_logs a JOIN public.payments p ON p.id = a.entity_id
  WHERE p.provider_payment_ref = 'EBPAY-E1' AND a.action = 'PAYMENT_NEEDS_RECONCILIATION'), 1,
  'E1: flagged once, not again on redelivery');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications n JOIN public.payments p
  ON n.payload ->> 'payment_id' = p.id::text
  WHERE p.provider_payment_ref = 'EBPAY-E1' AND n.recipient_user_id = '00000000-0000-0000-0000-000000000010'), 1,
  'E1: the Hostel Admin is told once');

DROP TRIGGER t_refuse ON public.allocations;
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_text((SELECT x ->> 'allocation_activated' || '|' || (x ->> 'needs_reconciliation')
  FROM pg_temp.eb_record('EB-E1', 'EBPAY-E1') x), 'true|false', 'E1: a later event activates and clears the flag');
RESET ROLE;
SELECT pg_temp.assert_text((SELECT status FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a4'), 'ACTIVE', 'E1: stay activated');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E2. A deleted allocation is never activated
-- -----------------------------------------------------------------------------
BEGIN;
UPDATE public.allocations SET status = 'PENDING_PAYMENT', deleted_at = now()
 WHERE id = '11111111-1111-1111-1111-1111111100a4';
SELECT pg_temp.eb_order('EB-E2', interval '10 minutes');
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_text((SELECT x ->> 'outcome' || '|' || (x ->> 'allocation_activated')
  FROM pg_temp.eb_record('EB-E2', 'EBPAY-E2') x), 'RECORDED|false', 'E2: recorded, nothing activated');
RESET ROLE;
SELECT pg_temp.assert_text((SELECT status FROM public.allocations
  WHERE id = '11111111-1111-1111-1111-1111111100a4'), 'PENDING_PAYMENT', 'E2: deleted allocation untouched');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E3. Claiming orders: environment, status, age window, lease
-- -----------------------------------------------------------------------------
BEGIN;
UPDATE public.payment_orders SET next_gateway_check_at = 'infinity';
SELECT pg_temp.eb_order('EB-DUE', interval '10 minutes');
SELECT pg_temp.eb_order('EB-CANCELLED', interval '2 days', 'CANCELLED');
SELECT pg_temp.eb_order('EB-TEST', interval '10 minutes', 'PENDING', 'test', '11111111-1111-1111-1111-111111110e02');
SELECT pg_temp.eb_order('EB-FRESH', interval '1 minute', 'CANCELLED');
SELECT pg_temp.eb_order('EB-OLD', interval '31 days', 'CANCELLED');
SELECT pg_temp.eb_order('EB-PAID', interval '1 day', 'PAID');
SELECT pg_temp.assume_service();
CREATE TEMP TABLE e3 ON COMMIT DROP AS SELECT * FROM public.fn_claim_easebuzz_orders('prod', 40);
SELECT pg_temp.assert_text((SELECT string_agg(provider_order_ref, ',' ORDER BY provider_order_ref) FROM e3),
  'EB-CANCELLED,EB-DUE', 'E3: only live, unpaid orders inside the window (CANCELLED included)');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_easebuzz_orders('prod', 40)), 0,
  'E3: claimed orders are leased');
SELECT pg_temp.assert_text((SELECT string_agg(provider_order_ref, ',') FROM public.fn_claim_easebuzz_orders('test', 40)),
  'EB-TEST', 'E3: a test order is only given to the test environment');
SELECT pg_temp.assert_error($$SELECT * FROM public.fn_claim_easebuzz_orders('live', 40)$$, '%environment%',
  'E3: unknown environment refused');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E4. Back-off and retirement
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.eb_order('EB-10M', interval '10 minutes', 'CANCELLED');
SELECT pg_temp.eb_order('EB-2H', interval '2 hours', 'CANCELLED');
SELECT pg_temp.eb_order('EB-10H', interval '10 hours', 'CANCELLED');
SELECT pg_temp.eb_order('EB-2D', interval '2 days');
SELECT pg_temp.eb_order('EB-4D', interval '4 days', 'PENDING', 'prod', '11111111-1111-1111-1111-111111110e02');
SELECT pg_temp.eb_order('EB-4DC', interval '4 days', 'CANCELLED');
SELECT pg_temp.eb_order('EB-15D', interval '15 days', 'PENDING', 'prod', '11111111-1111-1111-1111-111111110e03');
SELECT pg_temp.assume_service();
CREATE TEMP TABLE e4 ON COMMIT DROP AS
SELECT po.provider_order_ref AS ref,
       public.fn_note_payment_order_check(po.id, 'preinitiated', po.provider_order_ref <> 'EB-15D') AS result
  FROM public.payment_orders po
 WHERE po.provider_order_ref IN ('EB-10M', 'EB-2H', 'EB-10H', 'EB-2D', 'EB-4D', 'EB-4DC', 'EB-15D');
RESET ROLE;
SELECT pg_temp.assert_text((SELECT string_agg(e4.ref || '=' || e4.result || '/' ||
    CASE WHEN po.next_gateway_check_at = 'infinity' THEN 'never'
         ELSE (extract(epoch FROM po.next_gateway_check_at - now()) / 60)::int::text END, ' ' ORDER BY po.created_at DESC, e4.ref)
  FROM e4 JOIN public.payment_orders po ON po.provider_order_ref = e4.ref),
  'EB-10M=CANCELLED/10 EB-2H=CANCELLED/30 EB-10H=CANCELLED/180 EB-2D=PENDING/720 '
  || 'EB-4D=EXPIRED/never EB-4DC=CANCELLED/never EB-15D=PENDING/never',
  'E4: back-off by age, EXPIRED only by a definite answer after 72 hours');
-- A capture on a retired order is still recorded, and flagged.
SELECT pg_temp.assume_service();
SELECT pg_temp.assert_text((SELECT x ->> 'outcome' || '|' || (x ->> 'reason')
  FROM pg_temp.eb_record('EB-4D', 'EBPAY-E4') x), 'RECORDED|stale_order', 'E4: a late capture is never lost');
SELECT pg_temp.assert_text((SELECT public.fn_note_payment_order_check(id, 'failure', true)
  FROM public.payment_orders WHERE provider_order_ref = 'EB-4D'), NULL, 'E4: a PAID order is never changed');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E5. Refund work list, dashboard refunds, and who may process a refund
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.eb_order('EB-E5', interval '1 day');
SELECT pg_temp.assume_service();
SELECT pg_temp.eb_record('EB-E5', 'EBPAY-E5');
RESET ROLE;
INSERT INTO public.refunds (id, tenant_id, property_id, student_id, payment_id, amount_paise, reason, mode,
                            status, initiated_by)
SELECT '99999999-0000-0000-0000-0000000000d5', tenant_id, property_id, student_id, id, 100, 'test',
       'ORIGINAL_METHOD', 'PENDING_APPROVAL', '00000000-0000-0000-0000-000000000013'
  FROM public.payments WHERE provider_payment_ref = 'EBPAY-E5';
UPDATE public.refunds SET status = 'APPROVED', approved_by = '00000000-0000-0000-0000-000000000010',
       approved_at = now()
 WHERE id = '99999999-0000-0000-0000-0000000000d5';
UPDATE public.role_assignments SET permissions = COALESCE(permissions, '{}'::jsonb) || '{"payments_view": true, "refunds": true}'::jsonb
 WHERE user_id IN ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000013');

SELECT pg_temp.assume('00000000-0000-0000-0000-000000000011');
SELECT pg_temp.assert_text(concat_ws('|',
  public.can_manage_refunds(auth.uid(), '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001'),
  public.can_process_refunds(auth.uid(), '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')),
  't|f', 'E5: a Warden with the refunds key may request, not process');
SELECT pg_temp.assert_error($$SELECT public.fn_start_refund_processing('99999999-0000-0000-0000-0000000000d5')$$,
  'Not authorized%', 'E5: a Warden cannot start a payout');
SELECT pg_temp.assert_error(
  $$SELECT public.fn_complete_refund('99999999-0000-0000-0000-0000000000d5', 'COMPLETED', 'X', NULL)$$,
  'Not authorized%', 'E5: a Warden cannot complete a refund');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000013');
SELECT pg_temp.assert_text(public.can_process_refunds('00000000-0000-0000-0000-000000000010',
  '11111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-11111111a001')::text, 'false',
  'E5: a client may ask only about itself');
SELECT pg_temp.assert_text((SELECT status || '|' || attempt_count
  FROM public.fn_start_refund_processing('99999999-0000-0000-0000-0000000000d5')), 'PROCESSING|1',
  'E5: an Accountant with the refunds key starts the payout');
RESET ROLE;

SELECT pg_temp.assume_service();
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_easebuzz_refunds('prod', 20)
  WHERE id = '99999999-0000-0000-0000-0000000000d5'), 0, 'E5: a refund without a gateway reference is not claimed');
UPDATE public.refunds SET provider_refund_ref = 'RF-E5', last_attempt_at = now() - interval '2 hours'
 WHERE id = '99999999-0000-0000-0000-0000000000d5';
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_easebuzz_refunds('test', 20)
  WHERE id = '99999999-0000-0000-0000-0000000000d5'), 0, 'E5: a live refund is never given to the test environment');
SELECT pg_temp.assert_text((SELECT easebuzz_id || '|' || provider_refund_ref
  FROM public.fn_claim_easebuzz_refunds('prod', 20) WHERE id = '99999999-0000-0000-0000-0000000000d5'),
  'EBPAY-E5|RF-E5', 'E5: a refund in process is claimed after an hour');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.fn_claim_easebuzz_refunds('prod', 20)
  WHERE id = '99999999-0000-0000-0000-0000000000d5'), 0, 'E5: and not again before its next check');

-- A refund made from the Easebuzz dashboard: flagged once, invoice untouched.
SELECT pg_temp.assert_text((SELECT concat_ws('|', public.fn_flag_external_refund(id, 'RFX1', 500, 'refunded'))
  FROM public.payments WHERE provider_payment_ref = 'EBPAY-E5'), 't', 'E5: external refund flagged');
SELECT pg_temp.assert_text((SELECT concat_ws('|', public.fn_flag_external_refund(id, 'RFX1', 500, 'refunded'))
  FROM public.payments WHERE provider_payment_ref = 'EBPAY-E5'), 'f', 'E5: the same refund is not flagged twice');
RESET ROLE;
SELECT pg_temp.assert_text((SELECT concat_ws('|', p.metadata ->> 'reconciliation_reason',
    jsonb_array_length(p.metadata -> 'external_refunds'), i.status, i.refunded_paise)
  FROM public.payments p JOIN public.invoices i ON i.id = p.invoice_id
  WHERE p.provider_payment_ref = 'EBPAY-E5'), 'refunded_outside_app|1|PAID|0', 'E5: payment flagged, invoice unchanged');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E6. Capture health and the super admin alert
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.eb_order('EB-NEVER', interval '1 hour');
SELECT pg_temp.eb_order('EB-UNREC', interval '1 hour', 'CANCELLED');
SELECT pg_temp.eb_order('EB-NOHOOK', interval '1 hour', 'PENDING', 'prod', '11111111-1111-1111-1111-111111110e02');
SELECT pg_temp.eb_order('EB-LOOKED', interval '1 hour', 'PENDING', 'prod', '11111111-1111-1111-1111-111111110e03');
UPDATE public.payment_orders SET gateway_status = 'success_unverified', gateway_checked_at = now()
 WHERE provider_order_ref = 'EB-UNREC';
UPDATE public.payment_orders SET gateway_status = 'preinitiated', gateway_checked_at = now()
 WHERE provider_order_ref = 'EB-LOOKED';
INSERT INTO public.webhook_events (provider, event_id, event_type, payload, status, error, received_at) VALUES
  ('easebuzz', 'EBPAY-SKIP:transaction.success', 'transaction.success', '{"txnid":"nope"}', 'SKIPPED', 'unknown order', now()),
  ('easebuzz', 'EBPAY-NH:transaction.success.bad', 'transaction.success', '{}', 'FAILED', 'recorded later', now()),
  ('easebuzz', 'EBPAY-FAIL:transaction.success', 'transaction.success', '{}', 'FAILED', 'boom', now()),
  ('easebuzz', 'refund:RF-NEW:pending', 'refund', '{}', 'FAILED', 'not visible yet', now());
SELECT pg_temp.assume_service();
SELECT pg_temp.eb_record('EB-NOHOOK', 'EBPAY-NH');
UPDATE public.payments SET created_at = now() - interval '40 minutes' WHERE provider_payment_ref = 'EBPAY-NH';
SELECT pg_temp.assert_text((SELECT string_agg(kind || '=' || ref, ' ' ORDER BY kind, ref)
  FROM public.fn_payment_capture_health(3)
  WHERE ref LIKE 'EB-%' OR ref LIKE 'EBPAY-%' OR ref LIKE 'refund:RF-NEW%'),
  'ORDER_PENDING_STALE=EB-NEVER ORDER_SUCCESS_NOT_RECORDED=EB-UNREC PAYMENT_WITHOUT_WEBHOOK=EBPAY-NH '
  || 'SUCCESS_SKIPPED=EBPAY-SKIP:transaction.success WEBHOOK_FAILED=EBPAY-FAIL:transaction.success',
  'E6: each case is reported once; recorded, recently checked and very recent refund events are not');
RESET ROLE;
CREATE TEMP TABLE e6 ON COMMIT DROP AS SELECT public.fn_alert_payment_capture_health() AS n;
SELECT pg_temp.assert_eq((SELECT (n >= 5)::int FROM e6), 1, 'E6: every health row is alerted');
SELECT pg_temp.assert_eq((SELECT count(*) FROM public.notifications
  WHERE recipient_user_id = '00000000-0000-0000-0000-000000000001' AND payload ->> 'ref' = 'EB-NEVER'), 1,
  'E6: the super admin has one notification for the row');
DELETE FROM public.notifications WHERE payload ->> 'ref' = 'EB-NEVER';
SELECT pg_temp.assert_eq(public.fn_alert_payment_capture_health(), 0, 'E6: a dismissed alert does not come back');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E7. Cron invoker: silent when nothing live is due, one call when something is
-- -----------------------------------------------------------------------------
BEGIN;
DELETE FROM net.http_request_queue;
UPDATE public.payment_orders SET next_gateway_check_at = 'infinity';
DELETE FROM vault.secrets WHERE name = 'INTERNAL_FUNCTION_SECRET';
SELECT vault.create_secret('test-only-value', 'INTERNAL_FUNCTION_SECRET');
SELECT pg_temp.eb_order('EB-T', interval '1 hour', 'PENDING', 'test');
SELECT public.fn_invoke_easebuzz_reconcile();
SELECT pg_temp.assert_eq((SELECT count(*) FROM net.http_request_queue), 0, 'E7: no call for a test order or an idle queue');
SELECT pg_temp.eb_order('EB-L', interval '1 hour', 'CANCELLED');
SELECT public.fn_invoke_easebuzz_reconcile();
SELECT pg_temp.assert_eq((SELECT count(*) FROM net.http_request_queue WHERE url LIKE '%/functions/v1/easebuzz-reconcile'
  AND headers ->> 'x-hostylia-internal' = 'test-only-value'), 1, 'E7: one call when a live order is due');
SELECT pg_temp.assert_eq((SELECT count(*) FROM cron.job WHERE jobname IN ('easebuzz-reconcile', 'payment-capture-alert')), 2,
  'E7: both jobs are scheduled');
ROLLBACK;

-- -----------------------------------------------------------------------------
-- E8. None of this is callable by clients
-- -----------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.assert_eq((SELECT count(*)
  FROM unnest(ARRAY['anon', 'authenticated']) r(role)
  CROSS JOIN unnest(ARRAY[
    'public.fn_record_gateway_payment(text,text,text,bigint,text,jsonb)',
    'public.fn_claim_easebuzz_orders(text,integer)',
    'public.fn_note_payment_order_check(uuid,text,boolean)',
    'public.fn_claim_easebuzz_refunds(text,integer)',
    'public.fn_flag_external_refund(uuid,text,bigint,text)',
    'public.fn_payment_capture_health(integer)',
    'public.fn_alert_payment_capture_health()',
    'public.fn_invoke_easebuzz_reconcile()',
    'private.fn_flag_payment_for_review(uuid,text,text,jsonb,text)']) f(sig)
  WHERE has_function_privilege(r.role, f.sig, 'EXECUTE')), 0, 'E8: no client role may execute any of them');
SELECT pg_temp.assert_eq((SELECT count(*)
  FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r(role)
  CROSS JOIN unnest(ARRAY['private.refund_gateway_checks', 'private.payment_health_alerts']) t(name)
  WHERE has_table_privilege(r.role, t.name, 'SELECT, INSERT, UPDATE, DELETE')), 0,
  'E8: the bookkeeping tables are closed to API roles');
SELECT pg_temp.assert_eq(has_function_privilege('anon', 'public.can_process_refunds(uuid,uuid,uuid)', 'EXECUTE')::int, 0,
  'E8: anon cannot ask can_process_refunds');
SELECT pg_temp.assert_eq((SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
  AND tablename = 'payment_orders' AND cmd IN ('INSERT', 'ALL')), 0, 'E8: no client may insert payment orders');
SELECT pg_temp.assume('00000000-0000-0000-0000-000000000020');
SELECT pg_temp.assert_error($$SELECT pg_temp.eb_order_raw()$$, '%row-level security%',
  'E8: a student cannot plant an order for the reconcile job');
ROLLBACK;
