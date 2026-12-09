-- =============================================================================
-- GPM1 (2026-12-09): a short manual code per gate pass, for verifying a pass when the QR cannot be
-- scanned. Runs after the whole 20261208 batch (needs B3 fn_scan_gate_pass of 20261208090500, the
-- private.* permission helpers of 20261208092700 and the service-role-only check_rate_limit of
-- 20261208092500).
--
-- Problem (owner, 2026-12-09): the warden's "Enter manually" form asks for the Pass ID (uuid) and the
-- QR token (48 hex chars), but the student's Gate Pass page shows neither as text (and the raw token
-- must not be shown). When the scanner does not work, the warden cannot verify the pass at all.
--
-- Fix: each time the QR is (re)issued, a MANUAL CODE is issued with it:
--   * 8 characters of Crockford base32 (0-9 A-Z without I L O U), shown as XXXX-XXXX; 40 random bits
--     from extensions.gen_random_bytes.
--   * Stored only as gate_passes.manual_code_hash = hex(HMAC-SHA256(key, 'gpm1:' || pass_id || ':' ||
--     CODE)), where CODE is the 8 upper-case characters without the dash and key is a random 32-byte
--     server secret in private.gate_pass_code_keys (no client role can read it). The pass id in the MAC
--     means a code is only ever valid for its own pass. WHY keyed: the column is readable by every
--     role with SELECT on the row (linked parents, view-only staff, select('*') screens). An unkeyed
--     sha256 of a 40-bit code would be brute-forced offline in minutes; without the key the stored
--     value reveals nothing, and guessing is only possible online, where the rate limit below applies.
--     The MAC is computed only by private.gate_pass_manual_code_hash (SECURITY DEFINER, not exposed).
--   * public.fn_issue_gate_pass_codes(pass_id, qr_token_hash) sets BOTH hashes in one UPDATE and
--     returns the plaintext code once. It is SECURITY INVOKER: the update runs under the caller's RLS
--     (gp_student_cancel for the owning student, gp_admin_all / gp_warden_update for staff) and the
--     student self-update guard, exactly like the web reissueGatePassQrToken / mobile usePassQr update
--     it replaces. Only APPROVED / ACTIVE passes get codes (same rule as the QR).
--   * Rotation: trg_gate_passes_clear_manual_code clears manual_code_hash whenever qr_token_hash
--     changes without manual_code_hash changing in the same UPDATE. So an older client that rotates
--     only the token (pre-GPM1 web build, pre-GPM1 mobile build) can never leave a stale code valid:
--     the code shown on another device stops working together with the QR it was issued with.
--   * The code is valid only while the pass is scannable: OUT needs APPROVED (and not expired), IN
--     needs ACTIVE - enforced by the shared scan path below.
--
-- Scanning by code: public.fn_scan_gate_pass_by_code(pass_number, code, direction, idempotency_key,
-- device_id). Pass number: trimmed, case-insensitive (GP-YYMM-NNNNN). Code: dash / spaces optional,
-- case-insensitive, Crockford normalisation O -> 0, I / L -> 1.
--   * The pass is resolved by pass number ONLY among passes the caller may scan, with the exact rule
--     of fn_scan_gate_pass: private.can_manage_gate_events AND (private.is_hostel_admin OR
--     private.can_edit_gate_passes for the pass's block). pass_number is unique per property only, so
--     every in-scope candidate is checked; the code hash (which includes the pass id) picks one.
--   * Any miss - malformed input, no such pass in scope, no code issued, wrong code - is the same
--     generic answer {"error_code":"GATE_PASS_CODE_INVALID","message":"Pass not found or code
--     invalid"}: no oracle of which part was wrong or whether the pass exists elsewhere.
--   * Failed attempts are rate limited per caller: 10 failures per fixed 15-minute window (bucket
--     'gate-manual-fail:<uid>', public.check_rate_limit called server-side). Once the window is full
--     every attempt raises HINT GATE_MANUAL_RATE_LIMITED before any lookup. WHY a failure RETURNS
--     instead of RAISING: a raise rolls back the whole call, including the rate_limits increment, so
--     failures could never be counted. Successful scans do not count. Request-shape errors (bad
--     direction / idempotency key) raise before the counter and are not counted.
--   * A match runs the SAME scan as the QR path: private.gate_pass_scan_apply, which fn_scan_gate_pass
--     now also wraps (row lock, permission check, idempotency replay on 'mscan:' || key, expiry for
--     OUT, OUT needs APPROVED / IN needs ACTIVE, gate_events insert -> curfew trigger + B1
--     notifications, pass status update). The only difference: gate_events.method = 'MANUAL' and the
--     QR token checks are skipped (the code was verified instead).
--
-- fn_scan_gate_pass keeps its signature, grants, hints and behaviour (it becomes a thin wrapper).
-- Web scanGatePassByCode and the mobile manual-entry sheet call fn_scan_gate_pass_by_code through the
-- gate-scan Edge Function ({pass_number, code, ...} body), which adds the guardian late-entry SMS.
-- While gate-scan is not yet redeployed (it answers VALIDATION_FAILED to the code body) or not
-- deployed at all, both clients call fn_scan_gate_pass_by_code directly (granted to authenticated:
-- same scope, same failure counter; web sends the late-entry SMS itself, mobile skips it).
--
-- DEPLOY ORDER: this migration, then redeploy the gate-scan Edge Function (it gains the code body).
-- Manual entry already works in between through the direct RPC path above.
-- Clients feature-detect 'GPM1' and keep the Pass ID + token form until it exists.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Column, server-only HMAC key, lookup index, rotation trigger
-- -----------------------------------------------------------------------------
ALTER TABLE public.gate_passes ADD COLUMN IF NOT EXISTS manual_code_hash text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.gate_passes'::regclass AND conname = 'gate_passes_manual_code_hash_format'
  ) THEN
    ALTER TABLE public.gate_passes
      ADD CONSTRAINT gate_passes_manual_code_hash_format
      CHECK (manual_code_hash IS NULL OR manual_code_hash ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

COMMENT ON COLUMN public.gate_passes.manual_code_hash IS
  'GPM1: hex HMAC-SHA256 (server-only key, private.gate_pass_manual_code_hash) of ''gpm1:'' || id || '':'' || CODE, '
  'CODE being the 8-character Crockford manual code issued with the current QR (fn_issue_gate_pass_codes). '
  'Useless without the key. Cleared whenever qr_token_hash rotates without it.';

-- The HMAC key: one random row per database, generated here, never leaves Postgres. Only the owner
-- (postgres, BYPASSRLS) reads it, inside private.gate_pass_manual_code_hash. RLS on with no policy and
-- no grants: no client role, not even service_role, can select it. Rotating it (UPDATE the row) just
-- invalidates every code currently shown; the next QR refresh issues a new one.
CREATE TABLE IF NOT EXISTS private.gate_pass_code_keys (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  hmac_key bytea NOT NULL CHECK (octet_length(hmac_key) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.gate_pass_code_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.gate_pass_code_keys FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.gate_pass_code_keys FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO private.gate_pass_code_keys (id, hmac_key)
VALUES (1, extensions.gen_random_bytes(32))
ON CONFLICT (id) DO NOTHING;

-- MAC of one (pass, code). NULL for a malformed code (so it can never equal a stored hash). EXECUTE
-- for authenticated is needed because fn_issue_gate_pass_codes is SECURITY INVOKER; private is not
-- exposed over the Data API, and even as an oracle it would take ~2^40 calls to find a code.
CREATE OR REPLACE FUNCTION private.gate_pass_manual_code_hash(p_pass_id uuid, p_code text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key bytea;
BEGIN
  IF p_pass_id IS NULL OR p_code IS NULL OR p_code !~ '^[0-9A-HJKMNP-TV-Z]{8}$' THEN
    RETURN NULL;
  END IF;
  SELECT k.hmac_key INTO v_key FROM private.gate_pass_code_keys k WHERE k.id = 1;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'Gate pass code key is missing' USING ERRCODE = 'XX000', HINT = 'GATE_CODE_KEY_MISSING';
  END IF;
  RETURN encode(
    extensions.hmac(convert_to('gpm1:' || p_pass_id::text || ':' || p_code, 'UTF8'), v_key, 'sha256'),
    'hex'
  );
END $$;
REVOKE ALL ON FUNCTION private.gate_pass_manual_code_hash(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.gate_pass_manual_code_hash(uuid, text) TO authenticated, service_role;

-- Manual entry resolves by pass number across the caller's properties (the unique index is
-- (property_id, pass_number), which cannot serve a lookup without the property).
CREATE INDEX IF NOT EXISTS idx_gp_pass_number_upper
  ON public.gate_passes (upper(pass_number))
  WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION public.fn_gate_passes_clear_manual_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Fired only when qr_token_hash changed and manual_code_hash did not (see the WHEN clause).
  NEW.manual_code_hash := NULL;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_gate_passes_clear_manual_code() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gate_passes_clear_manual_code ON public.gate_passes;
CREATE TRIGGER trg_gate_passes_clear_manual_code
  BEFORE UPDATE ON public.gate_passes
  FOR EACH ROW
  WHEN (NEW.qr_token_hash IS DISTINCT FROM OLD.qr_token_hash
        AND NEW.manual_code_hash IS NOT DISTINCT FROM OLD.manual_code_hash)
  EXECUTE FUNCTION public.fn_gate_passes_clear_manual_code();

-- -----------------------------------------------------------------------------
-- 2. Shared scan implementation (was the body of fn_scan_gate_pass)
-- -----------------------------------------------------------------------------
-- p_uid is the scanning user. Never client-callable: private is not exposed and EXECUTE is revoked
-- from PUBLIC / anon / authenticated; only the SECURITY DEFINER wrappers below (owner) and
-- service_role reach it. p_method 'QR' checks p_token against qr_token_hash; 'MANUAL' is only passed
-- by fn_scan_gate_pass_by_code after it verified the manual code.
CREATE OR REPLACE FUNCTION private.gate_pass_scan_apply(
  p_uid uuid,
  p_pass_id uuid,
  p_token text,
  p_direction text,
  p_idempotency_key text,
  p_device_id text,
  p_method text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_gp public.gate_passes;
  v_key text;
  v_device text := NULLIF(btrim(coalesce(p_device_id, '')), '');
  v_ev public.gate_events;
  v_student_name text;
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('QR', 'MANUAL') THEN
    RAISE EXCEPTION 'Unknown scan method' USING ERRCODE = '22023', HINT = 'GATE_METHOD_INVALID';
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
    coalesce(private.can_manage_gate_events(p_uid, v_gp.tenant_id, v_gp.property_id), false)
    AND (coalesce(private.is_hostel_admin(p_uid, v_gp.tenant_id, v_gp.property_id), false)
         OR coalesce(private.can_edit_gate_passes(p_uid, v_gp.tenant_id, v_gp.property_id, v_gp.block_id), false))
  ) THEN
    IF coalesce(private.is_hostel_admin(p_uid, v_gp.tenant_id, v_gp.property_id), false)
       OR coalesce(private.can_view_gate_passes(p_uid, v_gp.tenant_id, v_gp.property_id), false)
       OR coalesce(private.can_manage_gate_events(p_uid, v_gp.tenant_id, v_gp.property_id), false)
       OR coalesce(private.can_student_view_gate_passes(p_uid, v_gp.student_id), false) THEN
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

  IF p_method = 'QR' AND v_gp.qr_token_hash IS NULL THEN
    RAISE EXCEPTION 'This pass has no QR issued' USING ERRCODE = '23514', HINT = 'GATE_PASS_NO_QR';
  END IF;

  IF p_direction = 'OUT' AND coalesce(v_gp.qr_expires_at, v_gp.expected_in_at) < now() THEN
    RAISE EXCEPTION 'This QR has expired' USING ERRCODE = '23514', HINT = 'GATE_PASS_QR_EXPIRED';
  END IF;

  IF p_method = 'QR' AND (
       p_token IS NULL
       OR encode(extensions.digest(p_token, 'sha256'), 'hex') <> lower(v_gp.qr_token_hash)
     ) THEN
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
    p_direction, p_method, p_uid, v_device, v_key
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

REVOKE ALL ON FUNCTION private.gate_pass_scan_apply(uuid, uuid, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.gate_pass_scan_apply(uuid, uuid, text, text, text, text, text)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 3. fn_scan_gate_pass: same signature, grants and behaviour; now a thin wrapper
-- -----------------------------------------------------------------------------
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
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  RETURN private.gate_pass_scan_apply(v_uid, p_pass_id, p_token, p_direction, p_idempotency_key, p_device_id, 'QR');
END $$;

REVOKE ALL ON FUNCTION public.fn_scan_gate_pass(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_scan_gate_pass(uuid, text, text, text, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Issue the QR token hash + a fresh manual code together
-- -----------------------------------------------------------------------------
-- Returns {gate_pass_id, pass_number, status, manual_code: 'XXXX-XXXX'}. The plaintext code exists
-- only in this result; only its hash is stored. Errors: NOT_AUTHENTICATED (28000),
-- GATE_QR_HASH_INVALID (22023), GATE_PASS_NOT_FOUND (P0002: not visible to the caller),
-- GATE_FORBIDDEN (42501: visible but the caller may not update it), GATE_PASS_NOT_SCANNABLE (23514).
CREATE OR REPLACE FUNCTION public.fn_issue_gate_pass_codes(
  p_pass_id uuid,
  p_qr_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  c_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';  -- Crockford base32
  v_bytes bytea;
  v_num bigint := 0;
  v_code text := '';
  v_hash text := lower(btrim(coalesce(p_qr_token_hash, '')));
  v_id uuid;
  v_number text;
  v_status text;
  i int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF v_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'QR token hash must be 64 hex characters' USING ERRCODE = '22023', HINT = 'GATE_QR_HASH_INVALID';
  END IF;

  -- 40 random bits -> 8 x 5-bit Crockford symbols.
  v_bytes := extensions.gen_random_bytes(5);
  FOR i IN 0..4 LOOP
    v_num := v_num * 256 + get_byte(v_bytes, i);
  END LOOP;
  FOR i IN REVERSE 7..0 LOOP
    v_code := v_code || substr(c_alphabet, ((v_num >> (5 * i)) & 31)::int + 1, 1);
  END LOOP;

  -- Runs under the caller's RLS and the student self-update guard. Both hashes in one UPDATE, so
  -- trg_gate_passes_clear_manual_code does not fire.
  UPDATE public.gate_passes
     SET qr_token_hash = v_hash,
         manual_code_hash = private.gate_pass_manual_code_hash(p_pass_id, v_code)
   WHERE id = p_pass_id
     AND deleted_at IS NULL
     AND status IN ('APPROVED', 'ACTIVE')
  RETURNING id, pass_number, status INTO v_id, v_number, v_status;

  IF v_id IS NULL THEN
    SELECT gp.status INTO v_status FROM public.gate_passes gp
     WHERE gp.id = p_pass_id AND gp.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Gate pass not found' USING ERRCODE = 'P0002', HINT = 'GATE_PASS_NOT_FOUND';
    ELSIF v_status IN ('APPROVED', 'ACTIVE') THEN
      RAISE EXCEPTION 'You are not allowed to update this gate pass' USING ERRCODE = '42501', HINT = 'GATE_FORBIDDEN';
    END IF;
    RAISE EXCEPTION 'Cannot issue a QR for a % pass', lower(v_status)
      USING ERRCODE = '23514', HINT = 'GATE_PASS_NOT_SCANNABLE';
  END IF;

  RETURN jsonb_build_object(
    'gate_pass_id', v_id,
    'pass_number', v_number,
    'status', v_status,
    'manual_code', substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4)
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_issue_gate_pass_codes(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_issue_gate_pass_codes(uuid, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Scan by pass number + manual code
-- -----------------------------------------------------------------------------
-- Success: the fn_scan_gate_pass result object. Wrong / unknown pass or code: RETURNS
-- {"error_code":"GATE_PASS_CODE_INVALID","message":"Pass not found or code invalid"} (no raise, so the
-- failure counter commits). Too many failures: RAISE HINT GATE_MANUAL_RATE_LIMITED. Every other error is raised
-- by the shared scan path with the fn_scan_gate_pass hints.
CREATE OR REPLACE FUNCTION public.fn_scan_gate_pass_by_code(
  p_pass_number text,
  p_code text,
  p_direction text,
  p_idempotency_key text,
  p_device_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_fail_limit constant int := 10;
  c_fail_window constant int := 900;  -- seconds
  v_uid uuid := auth.uid();
  v_number text := upper(btrim(coalesce(p_pass_number, '')));
  v_code text := translate(upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')), 'OIL', '011');
  v_bucket text;
  v_failures int;
  v_pass_id uuid;
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  -- Request-shape errors are not code guesses: reject them before touching the failure counter.
  IF p_direction IS NULL OR p_direction NOT IN ('IN', 'OUT') THEN
    RAISE EXCEPTION 'Direction must be IN or OUT' USING ERRCODE = '22023', HINT = 'GATE_DIRECTION_INVALID';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(btrim(p_idempotency_key)) NOT BETWEEN 8 AND 100 THEN
    RAISE EXCEPTION 'Idempotency key must be 8 to 100 characters' USING ERRCODE = '22023', HINT = 'IDEMPOTENCY_KEY_INVALID';
  END IF;

  -- Same fixed window as public.check_rate_limit; read without incrementing.
  v_bucket := 'gate-manual-fail:' || v_uid::text;
  SELECT rl.counter INTO v_failures
    FROM public.rate_limits rl
   WHERE rl.bucket_key = v_bucket
     AND rl.window_start = to_timestamp(floor(extract(epoch FROM now()) / c_fail_window) * c_fail_window);
  IF coalesce(v_failures, 0) >= c_fail_limit THEN
    RAISE EXCEPTION 'Too many wrong pass codes. Wait 15 minutes and try again.'
      USING ERRCODE = 'P0001', HINT = 'GATE_MANUAL_RATE_LIMITED';
  END IF;

  IF v_number <> '' AND char_length(v_number) <= 40 AND v_code ~ '^[0-9A-HJKMNP-TV-Z]{8}$' THEN
    FOR r IN
      SELECT gp.id, gp.manual_code_hash
        FROM public.gate_passes gp
       WHERE upper(gp.pass_number) = v_number
         AND gp.deleted_at IS NULL
         AND gp.manual_code_hash IS NOT NULL
         AND coalesce(private.can_manage_gate_events(v_uid, gp.tenant_id, gp.property_id), false)
         AND (coalesce(private.is_hostel_admin(v_uid, gp.tenant_id, gp.property_id), false)
              OR coalesce(private.can_edit_gate_passes(v_uid, gp.tenant_id, gp.property_id, gp.block_id), false))
       ORDER BY gp.id
       FOR UPDATE OF gp
    LOOP
      IF r.manual_code_hash = private.gate_pass_manual_code_hash(r.id, v_code) THEN
        v_pass_id := r.id;
        EXIT;
      END IF;
    END LOOP;
  END IF;

  IF v_pass_id IS NULL THEN
    PERFORM public.check_rate_limit(v_bucket, c_fail_limit, c_fail_window);
    RETURN jsonb_build_object(
      'error_code', 'GATE_PASS_CODE_INVALID',
      'message', 'Pass not found or code invalid'
    );
  END IF;

  RETURN private.gate_pass_scan_apply(
    v_uid, v_pass_id, NULL, p_direction, p_idempotency_key, p_device_id, 'MANUAL'
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_scan_gate_pass_by_code(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_scan_gate_pass_by_code(text, text, text, text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_scan_gate_pass_by_code(text, text, text, text, text) IS
  'GPM1: manual gate check by pass number + 8-character manual code. Same scan as fn_scan_gate_pass '
  '(private.gate_pass_scan_apply, method MANUAL). A miss returns error_code GATE_PASS_CODE_INVALID; '
  '10 misses per 15 minutes per caller raise GATE_MANUAL_RATE_LIMITED.';

INSERT INTO public.backend_capabilities (key) VALUES ('GPM1') ON CONFLICT DO NOTHING;
