-- Add the WHATSAPP channel (MSG91 named-variable template gate_pass_approved, added to
-- send-notification) to fn_decide_gate_pass(), alongside the existing gate_pass_approved SMS send.
-- Body otherwise identical to the deployed 20261208090400 definition. Never fails the decision: sits
-- in the same exception-safe block as the SMS dispatch above it.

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

  -- gate_pass_approved SMS + WhatsApp (web parity, with the expected_in_at typo fixed). Never fails
  -- the decision.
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
        -- Same event, over WhatsApp (MSG91 gate_pass_approved named-variable template).
        PERFORM public.fn_dispatch_notification(
          'WHATSAPP', 'gate_pass_approved',
          jsonb_build_object('phone', v_phone),
          jsonb_build_object(
            'name', coalesce(v_name, 'Student'),
            'pass_id', coalesce(v_gp.pass_number, left(v_gp.id::text, 8)),
            'return_by', coalesce(public.fn_format_property_time(v_gp.expected_in_at, v_gp.property_id), '-')
          ),
          'GATE_PASS_APPROVED', v_gp.tenant_id, v_gp.property_id, v_gp.id::text || '-whatsapp'
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_decide_gate_pass: SMS/WhatsApp dispatch failed for gate pass %: %', v_gp.id, SQLERRM;
    END;
  END IF;

  RETURN v_gp;
END $$;

REVOKE ALL ON FUNCTION public.fn_decide_gate_pass(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_decide_gate_pass(uuid, text, text) TO authenticated, service_role;
