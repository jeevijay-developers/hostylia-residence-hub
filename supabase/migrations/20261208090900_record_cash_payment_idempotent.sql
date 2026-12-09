-- =============================================================================
-- B12 (Mobile v2 backend contract): idempotent manual (cash/offline) payment recording.
--
-- Called by the `record-cash-payment` Edge Function with the CALLER's JWT, so auth.uid() is the staff
-- member and the existing record_manual_payment (SECURITY DEFINER) keeps doing every money check:
-- can_create_payments (HOSTEL_ADMIN, ACCOUNTANT, or a WARDEN granted payments_create), invoice state,
-- amount <= outstanding balance, allocation activation. Nothing here marks an online payment as
-- successful; this is the existing manual path only. Money stays bigint paise.
--
-- Idempotency (contract 0.5): the client sends one UUID per user intent as p_request_id. It is stored
-- on payments.client_request_id (same pattern as invoices.client_request_id) inside the same
-- transaction as the payment row and the audit row, so a retry can never double-record:
--   * the caller is authorized first (invoice visible in a tenant where they hold a role, and
--     can_create_payments for the invoice's property), so a replay never reveals a payment to someone
--     who may no longer record it;
--   * a transaction-scoped advisory lock on the key serialises concurrent retries;
--   * the replay lookup is scoped to the invoice's tenant;
--   * a replay by the same user with the same invoice / amount / mode returns the first payment with
--     replayed = true and writes nothing;
--   * the same key with different parameters, or by a different user, fails IDEMPOTENCY_KEY_REUSED.
--
-- Audit: the MANUAL_PAYMENT_RECORDED row web recordManualPayment writes (service role there), written
-- here in the same transaction, plus client_request_id and channel 'mobile'.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code. record_manual_payment's
-- messages are re-raised unchanged with a hint added.
-- =============================================================================

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_payments_tenant_client_request
  ON public.payments (tenant_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.fn_record_cash_payment(
  p_request_id uuid,
  p_invoice_id uuid,
  p_mode text,
  p_amount_paise bigint,
  p_offline_reference text DEFAULT NULL,
  p_cheque_date date DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_existing public.payments%ROWTYPE;
  v_inv_tenant uuid;
  v_inv_property uuid;
  v_pay public.payments%ROWTYPE;
  v_msg text;
  v_reference text := nullif(btrim(coalesce(p_offline_reference, '')), '');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'Idempotency key is required' USING ERRCODE = '22023', HINT = 'IDEMPOTENCY_KEY_INVALID';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('CASH', 'CHEQUE', 'BANK_TRANSFER', 'UPI', 'OTHER') THEN
    RAISE EXCEPTION 'Payment mode is not supported' USING ERRCODE = '22023', HINT = 'PAYMENT_MODE_INVALID';
  END IF;
  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than 0' USING ERRCODE = '22023', HINT = 'PAYMENT_AMOUNT_INVALID';
  END IF;
  IF v_reference IS NOT NULL AND char_length(v_reference) > 120 THEN
    RAISE EXCEPTION 'Reference must be 120 characters or fewer' USING ERRCODE = '22023', HINT = 'PAYMENT_REFERENCE_INVALID';
  END IF;
  IF v_notes IS NOT NULL AND char_length(v_notes) > 500 THEN
    RAISE EXCEPTION 'Notes must be 500 characters or fewer' USING ERRCODE = '22023', HINT = 'PAYMENT_NOTES_INVALID';
  END IF;

  -- Authorize BEFORE revealing any stored state (a replay included). Someone with no active role in
  -- the invoice's tenant gets the same "not found" as for a missing invoice; someone in the tenant who
  -- may not record payments for the invoice's property gets record_manual_payment's own message.
  SELECT tenant_id, property_id INTO v_inv_tenant, v_inv_property
    FROM public.invoices WHERE id = p_invoice_id;
  IF NOT FOUND OR NOT public.has_any_tenant_role(v_uid, v_inv_tenant) THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002', HINT = 'INVOICE_NOT_FOUND';
  END IF;
  IF NOT public.can_create_payments(v_uid, v_inv_tenant, v_inv_property) THEN
    RAISE EXCEPTION 'Only finance staff may record payments' USING ERRCODE = '42501', HINT = 'PAYMENT_FORBIDDEN';
  END IF;

  -- Serialise concurrent retries of the same intent.
  PERFORM pg_advisory_xact_lock(hashtextextended('cash-payment:' || p_request_id::text, 0));

  -- Replay? Scoped to the invoice's tenant (the unique key is (tenant_id, client_request_id)) and
  -- re-checked against the caller, invoice, amount and mode below.
  SELECT * INTO v_existing
    FROM public.payments
   WHERE tenant_id = v_inv_tenant
     AND client_request_id = p_request_id
   ORDER BY created_at
   LIMIT 1;
  IF FOUND THEN
    IF v_existing.recorded_by IS DISTINCT FROM v_uid
       OR v_existing.invoice_id IS DISTINCT FROM p_invoice_id
       OR v_existing.amount_paise IS DISTINCT FROM p_amount_paise
       OR v_existing.mode IS DISTINCT FROM p_mode THEN
      RAISE EXCEPTION 'This request key was already used for a different payment'
        USING ERRCODE = '23505', HINT = 'IDEMPOTENCY_KEY_REUSED';
    END IF;
    RETURN jsonb_build_object(
      'payment_id', v_existing.id,
      'payment_number', v_existing.payment_number,
      'amount_paise', v_existing.amount_paise,
      'invoice_id', v_existing.invoice_id,
      'student_id', v_existing.student_id,
      'replayed', true
    );
  END IF;

  BEGIN
    v_pay := public.record_manual_payment(
      p_invoice_id, p_mode, p_amount_paise, v_reference, p_cheque_date, v_notes
    );
  EXCEPTION WHEN raise_exception THEN
    v_msg := SQLERRM;
    IF v_msg = 'Not authenticated' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
    ELSIF v_msg = 'Amount must be greater than 0' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = '22023', HINT = 'PAYMENT_AMOUNT_INVALID';
    ELSIF v_msg = 'Invoice not found' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = 'P0002', HINT = 'INVOICE_NOT_FOUND';
    ELSIF v_msg = 'Only finance staff may record payments' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = '42501', HINT = 'PAYMENT_FORBIDDEN';
    ELSIF v_msg LIKE 'Cannot record a payment against a % invoice' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = '23514', HINT = 'INVOICE_NOT_PAYABLE';
    ELSIF v_msg LIKE 'Amount exceeds outstanding balance%' THEN
      RAISE EXCEPTION '%', v_msg USING ERRCODE = '22023', HINT = 'AMOUNT_EXCEEDS_BALANCE';
    END IF;
    RAISE;
  END;

  UPDATE public.payments
     SET client_request_id = p_request_id
   WHERE id = v_pay.id;

  INSERT INTO public.audit_logs (
    tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data
  ) VALUES (
    v_pay.tenant_id, v_pay.property_id, v_uid, 'MANUAL_PAYMENT_RECORDED', 'payments', v_pay.id,
    jsonb_build_object(
      'invoice_id', p_invoice_id,
      'amount_paise', p_amount_paise,
      'mode', p_mode,
      'payment_number', v_pay.payment_number,
      'offline_reference', v_reference,
      'client_request_id', p_request_id,
      'channel', 'mobile'
    )
  );

  RETURN jsonb_build_object(
    'payment_id', v_pay.id,
    'payment_number', v_pay.payment_number,
    'amount_paise', v_pay.amount_paise,
    'invoice_id', v_pay.invoice_id,
    'student_id', v_pay.student_id,
    'replayed', false
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_record_cash_payment(uuid, uuid, text, bigint, text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_record_cash_payment(uuid, uuid, text, bigint, text, date, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B12') ON CONFLICT DO NOTHING;
