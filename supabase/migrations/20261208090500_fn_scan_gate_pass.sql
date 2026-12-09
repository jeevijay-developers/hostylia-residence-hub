-- =============================================================================
-- B3 (Mobile v2 backend contract): fn_scan_gate_pass(p_pass_id, p_token, p_direction,
--                                                      p_idempotency_key, p_device_id).
--
-- Server-side port of web scanGatePass (src/lib/operations.functions.ts). The mobile app calls it
-- through the gate-scan Edge Function (with the user's JWT, so auth.uid() is the scanning staff member);
-- the EF adds the guardian late-entry SMS. Mobile never calls the RPC directly.
--
-- QR content: {"id":"<pass uuid>","t":"<token>"}; gate_passes.qr_token_hash = sha256_hex(token).
-- The token is compared here (pgcrypto lives in the "extensions" schema), never on the client.
--
-- Rules (same as web unless noted):
--   * Authorization = the RLS a direct scan would need: ge_warden_insert (can_manage_gate_events) AND
--     the pass update (gp_admin_all: is_hostel_admin, or gp_warden_update: can_edit_gate_passes).
--     A caller who cannot see the pass at all gets GATE_PASS_NOT_FOUND (no cross-tenant oracle).
--   * Expiry is enforced for OUT only: coalesce(qr_expires_at, expected_in_at) < now(). (Web only
--     checked qr_expires_at; a NULL expiry now falls back to expected_in_at.)
--   * OUT needs APPROVED. ACTIVE -> GATE_PASS_ALREADY_OUT (stricter than web, which re-accepted OUT
--     on an ACTIVE pass; contract open point 2). IN needs ACTIVE.
--   * is_late is set by the BEFORE trigger trg_ge_curfew exactly as for web inserts (late if the event is
--     after expected_in_at or after the property curfew in the property timezone).
--   * In-app notifications come from the B1 trigger on gate_events.
--   * Idempotency: gate_events.idempotency_key = 'mscan:' || p_idempotency_key, unique per tenant
--     (gate_events_tenant_id_idempotency_key_key). A replay returns the original event with
--     replayed = true and changes nothing. The same key for another pass or direction raises
--     IDEMPOTENCY_KEY_REUSED. (Web keeps its own 'gp:{id}:{dir}:{minute}' keys; no overlap.)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_scan_gate_pass(
  p_pass_id uuid,
  p_token text,
  p_direction text,
  p_idempotency_key text,
  p_device_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_gp public.gate_passes;
  v_key text;
  v_device text := NULLIF(btrim(coalesce(p_device_id, '')), '');
  v_ev public.gate_events;
  v_student_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_direction IS NULL OR p_direction NOT IN ('IN', 'OUT') THEN
    RAISE EXCEPTION 'Direction must be IN or OUT' USING ERRCODE = '22023', HINT = 'GATE_DIRECTION_INVALID';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 100 THEN
    RAISE EXCEPTION 'Idempotency key must be 8 to 100 characters' USING ERRCODE = '22023', HINT = 'IDEMPOTENCY_KEY_INVALID';
  END IF;
  IF v_device IS NOT NULL AND char_length(v_device) > 100 THEN
    v_device := left(v_device, 100);
  END IF;
  v_key := 'mscan:' || btrim(p_idempotency_key);

  SELECT * INTO v_gp FROM public.gate_passes
   WHERE id = p_pass_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate pass not found' USING ERRCODE = 'P0002', HINT = 'GATE_PASS_NOT_FOUND';
  END IF;

  IF NOT (
    public.can_manage_gate_events(v_uid, v_gp.tenant_id, v_gp.property_id)
    AND (public.is_hostel_admin(v_uid, v_gp.tenant_id, v_gp.property_id)
         OR public.can_edit_gate_passes(v_uid, v_gp.tenant_id, v_gp.property_id, v_gp.block_id))
  ) THEN
    IF public.is_hostel_admin(v_uid, v_gp.tenant_id, v_gp.property_id)
       OR public.can_view_gate_passes(v_uid, v_gp.tenant_id, v_gp.property_id)
       OR public.can_manage_gate_events(v_uid, v_gp.tenant_id, v_gp.property_id)
       OR public.can_student_view_gate_passes(v_uid, v_gp.student_id) THEN
      RAISE EXCEPTION 'You are not allowed to scan this gate pass' USING ERRCODE = '42501', HINT = 'GATE_FORBIDDEN';
    END IF;
    RAISE EXCEPTION 'Gate pass not found' USING ERRCODE = 'P0002', HINT = 'GATE_PASS_NOT_FOUND';
  END IF;

  SELECT s.full_name INTO v_student_name FROM public.students s WHERE s.id = v_gp.student_id;

  -- Replay: the same intent was already recorded. No other checks, no side effects.
  SELECT * INTO v_ev FROM public.gate_events
   WHERE tenant_id = v_gp.tenant_id AND idempotency_key = v_key;
  IF FOUND THEN
    IF v_ev.gate_pass_id IS DISTINCT FROM v_gp.id OR v_ev.direction IS DISTINCT FROM p_direction THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different scan'
        USING ERRCODE = '23505', HINT = 'IDEMPOTENCY_KEY_REUSED';
    END IF;
    RETURN jsonb_build_object(
      'gate_event_id', v_ev.id,
      'gate_pass_id', v_gp.id,
      'student_id', v_gp.student_id,
      'student_name', v_student_name,
      'pass_number', v_gp.pass_number,
      'direction', v_ev.direction,
      'status', v_gp.status,
      'is_late', v_ev.is_late,
      'event_at', v_ev.event_at,
      'replayed', true
    );
  END IF;

  IF v_gp.qr_token_hash IS NULL THEN
    RAISE EXCEPTION 'This pass has no QR issued' USING ERRCODE = '23514', HINT = 'GATE_PASS_NO_QR';
  END IF;

  IF p_direction = 'OUT' AND coalesce(v_gp.qr_expires_at, v_gp.expected_in_at) < now() THEN
    RAISE EXCEPTION 'This QR has expired' USING ERRCODE = '23514', HINT = 'GATE_PASS_QR_EXPIRED';
  END IF;

  IF p_token IS NULL
     OR encode(extensions.digest(p_token, 'sha256'), 'hex') <> lower(v_gp.qr_token_hash) THEN
    RAISE EXCEPTION 'Invalid QR code' USING ERRCODE = '22023', HINT = 'GATE_PASS_TOKEN_INVALID';
  END IF;

  IF p_direction = 'OUT' THEN
    IF v_gp.status = 'ACTIVE' THEN
      RAISE EXCEPTION 'This student is already out on this pass' USING ERRCODE = '23514', HINT = 'GATE_PASS_ALREADY_OUT';
    ELSIF v_gp.status <> 'APPROVED' THEN
      RAISE EXCEPTION 'Cannot check out from status %', v_gp.status USING ERRCODE = '23514', HINT = 'GATE_PASS_NOT_APPROVED';
    END IF;
  ELSIF v_gp.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Pass not currently active' USING ERRCODE = '23514', HINT = 'GATE_PASS_NOT_ACTIVE';
  END IF;

  -- The pass row lock serializes scans of this pass; ON CONFLICT covers a key raced from another pass.
  INSERT INTO public.gate_events (
    tenant_id, property_id, block_id, student_id, gate_pass_id,
    direction, method, recorded_by, device_id, idempotency_key
  ) VALUES (
    v_gp.tenant_id, v_gp.property_id, v_gp.block_id, v_gp.student_id, v_gp.id,
    p_direction, 'QR', v_uid, v_device, v_key
  )
  ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
  RETURNING * INTO v_ev;
  IF v_ev.id IS NULL THEN
    RAISE EXCEPTION 'This idempotency key was already used for a different scan'
      USING ERRCODE = '23505', HINT = 'IDEMPOTENCY_KEY_REUSED';
  END IF;

  IF p_direction = 'OUT' THEN
    UPDATE public.gate_passes SET status = 'ACTIVE', actual_out_at = now()
     WHERE id = v_gp.id RETURNING * INTO v_gp;
  ELSE
    UPDATE public.gate_passes SET status = 'COMPLETED', actual_in_at = now()
     WHERE id = v_gp.id RETURNING * INTO v_gp;
  END IF;

  RETURN jsonb_build_object(
    'gate_event_id', v_ev.id,
    'gate_pass_id', v_gp.id,
    'student_id', v_gp.student_id,
    'student_name', v_student_name,
    'pass_number', v_gp.pass_number,
    'direction', v_ev.direction,
    'status', v_gp.status,
    'is_late', v_ev.is_late,
    'event_at', v_ev.event_at,
    'replayed', false
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_scan_gate_pass(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_scan_gate_pass(uuid, text, text, text, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B3') ON CONFLICT DO NOTHING;
