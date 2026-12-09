-- =============================================================================
-- B2 (Mobile v2 backend contract): fn_decide_gate_pass(p_pass_id, p_decision, p_reason).
--
-- Ports web decideGatePass (src/lib/operations.functions.ts) into one transaction, adding:
--   * a row lock (SELECT ... FOR UPDATE), so two approvers racing the same pass cannot both decide it;
--   * a server-side approver type (HOSTEL_ADMIN / WARDEN) instead of a client-supplied role;
--   * a gate_pass_approvals row written in the same transaction as the status change.
--
-- Authorization mirrors the gate_passes RLS a direct update would hit:
--   gp_admin_all     -> is_hostel_admin(uid, tenant, property)                   => approver HOSTEL_ADMIN
--   gp_warden_update -> can_edit_gate_passes(uid, tenant, property, block_id)    => approver WARDEN
-- A caller who cannot even see the pass (gp_warden_select: can_view_gate_passes; or admin) gets
-- GATE_PASS_NOT_FOUND, so another tenant's pass id is indistinguishable from a missing one.
--
-- Decidable statuses are exactly web's: PENDING_WARDEN, PENDING_PARENT (legacy), DRAFT.
-- Same decision twice returns the row unchanged (idempotent retry, no second approval row, no SMS).
-- REJECTED requires a reason (amended during implementation; contract v1 had it optional).
--
-- Notifications:
--   * in-app (student + guardians): the B1.1 trigger fires from the status update;
--   * gate_pass_approved SMS to the student: sent here, via fn_dispatch_notification, for callers of this
--     RPC. Since the Collab step web decideGatePass calls this RPC too once B2 is live (its own SMS stays
--     only on the legacy pre-B2 path), so each decision sends at most one SMS. send-notification also
--     dedupes on (eventType, phone, templateKey, referenceId = pass id), which both paths share.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_decide_gate_pass(
  p_pass_id uuid,
  p_decision text,
  p_reason text DEFAULT NULL
)
RETURNS public.gate_passes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_gp public.gate_passes;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_approver text;
  v_phone text;
  v_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Decision must be APPROVED or REJECTED' USING ERRCODE = '22023', HINT = 'GATE_DECISION_INVALID';
  END IF;
  IF v_reason IS NOT NULL AND char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'Reason must be at most 300 characters' USING ERRCODE = '22023', HINT = 'GATE_REASON_TOO_LONG';
  END IF;

  SELECT * INTO v_gp FROM public.gate_passes
   WHERE id = p_pass_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate pass not found' USING ERRCODE = 'P0002', HINT = 'GATE_PASS_NOT_FOUND';
  END IF;

  IF public.is_hostel_admin(v_uid, v_gp.tenant_id, v_gp.property_id) THEN
    v_approver := 'HOSTEL_ADMIN';
  ELSIF public.can_edit_gate_passes(v_uid, v_gp.tenant_id, v_gp.property_id, v_gp.block_id) THEN
    v_approver := 'WARDEN';
  ELSIF public.can_view_gate_passes(v_uid, v_gp.tenant_id, v_gp.property_id)
        OR public.can_student_view_gate_passes(v_uid, v_gp.student_id) THEN
    -- The caller can see the pass (staff without the edit permission / scope, or its own student).
    RAISE EXCEPTION 'You are not allowed to decide this gate pass' USING ERRCODE = '42501', HINT = 'GATE_FORBIDDEN';
  ELSE
    -- Not visible to the caller at all (other tenant / property, other students): same as missing.
    RAISE EXCEPTION 'Gate pass not found' USING ERRCODE = 'P0002', HINT = 'GATE_PASS_NOT_FOUND';
  END IF;

  -- Idempotent retry: already in the requested state.
  IF v_gp.status = p_decision THEN
    RETURN v_gp;
  END IF;

  IF v_gp.status NOT IN ('PENDING_WARDEN', 'PENDING_PARENT', 'DRAFT') THEN
    RAISE EXCEPTION 'This gate pass is no longer pending (status: %)', v_gp.status
      USING ERRCODE = '23514', HINT = 'GATE_PASS_NOT_PENDING';
  END IF;

  IF p_decision = 'REJECTED' AND v_reason IS NULL THEN
    RAISE EXCEPTION 'A reason is required to reject a gate pass' USING ERRCODE = '22023', HINT = 'GATE_REASON_REQUIRED';
  END IF;

  IF p_decision = 'APPROVED' THEN
    UPDATE public.gate_passes
       SET status = 'APPROVED', warden_approved_by = v_uid, warden_approved_at = now()
     WHERE id = v_gp.id
    RETURNING * INTO v_gp;
  ELSE
    UPDATE public.gate_passes
       SET status = 'REJECTED', decision_reason = v_reason
     WHERE id = v_gp.id
    RETURNING * INTO v_gp;
  END IF;

  INSERT INTO public.gate_pass_approvals (
    tenant_id, property_id, gate_pass_id, approver_type, approver_user_id, decision, reason
  ) VALUES (
    v_gp.tenant_id, v_gp.property_id, v_gp.id, v_approver, v_uid, p_decision, v_reason
  );

  -- gate_pass_approved SMS (web parity, with the expected_in_at typo fixed). Never fails the decision.
  IF p_decision = 'APPROVED' THEN
    BEGIN
      SELECT NULLIF(btrim(coalesce(s.phone, '')), ''), s.full_name
        INTO v_phone, v_name
        FROM public.students s WHERE s.id = v_gp.student_id;
      IF v_phone IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification(
          'SMS', 'gate_pass_approved',
          jsonb_build_object('phone', v_phone),
          jsonb_build_object(
            'name', coalesce(v_name, 'Student'),
            'pass_id', coalesce(v_gp.pass_number, left(v_gp.id::text, 8)),
            'return_by', coalesce(public.fn_format_property_time(v_gp.expected_in_at, v_gp.property_id), '-')
          ),
          'GATE_PASS_APPROVED', v_gp.tenant_id, v_gp.property_id, v_gp.id::text
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_decide_gate_pass: SMS dispatch failed for gate pass %: %', v_gp.id, SQLERRM;
    END;
  END IF;

  RETURN v_gp;
END $$;

REVOKE ALL ON FUNCTION public.fn_decide_gate_pass(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_decide_gate_pass(uuid, text, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B2') ON CONFLICT DO NOTHING;
