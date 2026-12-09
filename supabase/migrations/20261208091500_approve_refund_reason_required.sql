-- B21: fn_approve_refund requires a reason for both APPROVED and REJECTED.
--
-- CLAUDE.md: refund decisions are maker-checker with a mandatory reason, every transition audited.
-- Until now p_reason was optional in the DB (and the web approve schema), so an approval could be
-- recorded with no decision_reason.
--
-- Reproduced unchanged from the live definition (pg_get_functiondef, 2026-12-07): signature
-- (p_refund_id uuid, p_decision text, p_reason text DEFAULT NULL) RETURNS public.refunds, plpgsql,
-- SECURITY DEFINER, search_path public, the auth / decision / HOSTEL_ADMIN / pending-status /
-- self-approval checks and their message texts, the row lock, and the UPDATE of status,
-- approved_by, approved_at, decision_reason. The signature keeps its DEFAULT so existing callers
-- still resolve; a NULL reason is now rejected inside the function.
--
-- Changes:
--   * New check, before the row lock: btrim(p_reason) must be 3..500 chars.
--       NULL / shorter -> 'A reason is required to approve or reject a refund (at least 3 characters).'
--                         22023 REFUND_REASON_REQUIRED
--       longer         -> 'The reason must be at most 500 characters.'  22023 REFUND_REASON_TOO_LONG
--   * decision_reason is stored trimmed.
--   * Existing errors keep their message text; SQLSTATE + HINT added (contract §0.3):
--       'Not authenticated'                               28000 NOT_AUTHENTICATED
--       'p_decision must be APPROVED or REJECTED'         22023 REFUND_DECISION_INVALID
--       'Refund not found'                                P0002 REFUND_NOT_FOUND
--       'Only HOSTEL_ADMIN may approve/reject refunds'    42501 REFUND_FORBIDDEN
--       'Refund is not pending approval (status=%)'       23514 REFUND_NOT_PENDING
--       'Self-approval blocked'                           42501 REFUND_SELF_APPROVAL
--     The web surfaces error.message only (src/lib/finance.functions.ts decideRefund), so this is
--     invisible to it. The fn_refund_maker_checker trigger still backs up the self-approval block.
--   * Audit (Collab step, 2026-12-08): the decision writes REFUND_APPROVED / REFUND_REJECTED to audit_logs
--     in the same transaction (actor = auth.uid(), before / after snapshot of the decision columns,
--     metadata.channel = 'rpc'). Web decideRefund wrote this row itself with the service role; it stops
--     doing so once 'B21' is live, so web and mobile decisions leave the identical trail.
-- Grants are re-asserted to the live ACL (authenticated, service_role; not anon / PUBLIC).

CREATE OR REPLACE FUNCTION public.fn_approve_refund(
  p_refund_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_r public.refunds;
  v_before public.refunds;
  v_uid uuid := auth.uid();
  v_reason text := btrim(p_reason);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated'
      USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'p_decision must be APPROVED or REJECTED'
      USING ERRCODE = '22023', HINT = 'REFUND_DECISION_INVALID';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'A reason is required to approve or reject a refund (at least 3 characters).'
      USING ERRCODE = '22023', HINT = 'REFUND_REASON_REQUIRED';
  END IF;
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'The reason must be at most 500 characters.'
      USING ERRCODE = '22023', HINT = 'REFUND_REASON_TOO_LONG';
  END IF;

  SELECT * INTO v_r FROM public.refunds WHERE id = p_refund_id FOR UPDATE;
  IF v_r IS NULL THEN
    RAISE EXCEPTION 'Refund not found'
      USING ERRCODE = 'P0002', HINT = 'REFUND_NOT_FOUND';
  END IF;
  IF NOT public.is_hostel_admin(v_uid, v_r.tenant_id, v_r.property_id) THEN
    RAISE EXCEPTION 'Only HOSTEL_ADMIN may approve/reject refunds'
      USING ERRCODE = '42501', HINT = 'REFUND_FORBIDDEN';
  END IF;
  IF v_r.status NOT IN ('PENDING_APPROVAL', 'DRAFT') THEN
    RAISE EXCEPTION 'Refund is not pending approval (status=%)', v_r.status
      USING ERRCODE = '23514', HINT = 'REFUND_NOT_PENDING';
  END IF;
  IF p_decision = 'APPROVED' AND v_r.initiated_by = v_uid THEN
    RAISE EXCEPTION 'Self-approval blocked'
      USING ERRCODE = '42501', HINT = 'REFUND_SELF_APPROVAL';
  END IF;

  v_before := v_r;

  UPDATE public.refunds SET
    status = p_decision,
    approved_by = v_uid,
    approved_at = now(),
    decision_reason = v_reason
  WHERE id = p_refund_id
  RETURNING * INTO v_r;

  -- Same row web decideRefund used to write with the service role (action names unchanged).
  INSERT INTO public.audit_logs (
    tenant_id, property_id, actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
  VALUES (
    v_r.tenant_id, v_r.property_id, v_uid,
    CASE WHEN p_decision = 'APPROVED' THEN 'REFUND_APPROVED' ELSE 'REFUND_REJECTED' END,
    'refunds', v_r.id,
    jsonb_build_object(
      'payment_id', v_before.payment_id, 'amount_paise', v_before.amount_paise, 'status', v_before.status,
      'reason', v_before.reason, 'mode', v_before.mode, 'refund_number', v_before.refund_number,
      'initiated_by', v_before.initiated_by, 'approved_by', v_before.approved_by,
      'approved_at', v_before.approved_at, 'decision_reason', v_before.decision_reason),
    jsonb_build_object(
      'payment_id', v_r.payment_id, 'amount_paise', v_r.amount_paise, 'status', v_r.status,
      'reason', v_r.reason, 'mode', v_r.mode, 'refund_number', v_r.refund_number,
      'initiated_by', v_r.initiated_by, 'approved_by', v_r.approved_by,
      'approved_at', v_r.approved_at, 'decision_reason', v_r.decision_reason, 'decision', p_decision),
    jsonb_build_object('channel', 'rpc'));

  RETURN v_r;
END
$$;

REVOKE ALL ON FUNCTION public.fn_approve_refund(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_approve_refund(uuid, text, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B21') ON CONFLICT DO NOTHING;
