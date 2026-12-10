-- =============================================================================
-- B16 (Mobile v2 backend contract): push notifications.
--
--   1. public.device_push_tokens  - one row per Expo push token (one device install = one user).
--   2. public.background_jobs     - the durable outbox from DB-SCHEMA.md §73 (did not exist before this).
--   3. RPCs for mobile:           fn_register_push_token / fn_unregister_push_token (authenticated).
--   4. RPCs for the worker:       fn_claim_background_jobs / fn_finish_background_job(s) /
--                                 fn_push_dispatch_payloads / fn_record_push_token_failures (service_role).
--   5. Trigger on notifications:  every unread IN_APP row for a user who has a token enqueues one
--                                 PUSH_NOTIFICATION job (idempotency key 'push:' || notification id).
--   6. pg_cron:                   'push-dispatch' every minute (pg_net -> push-dispatch Edge Function, only
--                                 when work is due) and 'background-jobs-cleanup' daily.
--
-- Why device_push_tokens has no required tenant_id:
--   a push token belongs to a device installation and an auth user, not to a tenant. One user can be a
--   member of several tenants (a parent with children in two hostels, staff of two workspaces), and the
--   recipient of a notification is always a user (notifications.recipient_user_id). The optional
--   tenant_id only narrows WHICH tenant's notifications reach that device (the mobile "active workspace";
--   null = every tenant). Isolation is therefore per user (user_id = auth.uid()), which is strictly
--   narrower than tenant isolation. tenant_id is validated with is_tenant_member() on every register, so a
--   client cannot attach its device to a tenant it does not belong to.
--
-- Writes to device_push_tokens go only through the SECURITY DEFINER RPCs (no INSERT/UPDATE policy or
-- grant): a token that moves to a new user (logout -> other user logs in on the same phone, without the
-- old session unregistering) must be re-assigned, which RLS alone cannot do because the old row belongs to
-- someone else. The RPC takes the identity only from auth.uid().
--
-- Push never shows what the bell would hide: the trigger and the dispatcher both apply the
-- "notifications recipient read" policy rule (KYC_APPROVED/KYC_REJECTED, or is_student_kyc_verified).
--
-- Error convention (contract §0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- Re-runnable (QA BWR-6, 2026-12-08): IF NOT EXISTS on tables / indexes, DROP ... IF EXISTS before
-- triggers / policies, like the other v2 files; a hand-made background_jobs of another shape fails loudly.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. device_push_tokens
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.device_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Workspace this device is in; null = every tenant the user belongs to.
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  expo_push_token text NOT NULL UNIQUE
    CHECK (expo_push_token ~ '^Expo(nent)?PushToken\[.+\]$' AND char_length(expo_push_token) <= 255),
  platform text NOT NULL CHECK (platform IN ('ios', 'android')),
  device_id text CHECK (device_id IS NULL OR char_length(device_id) <= 200),       -- app installation id
  app_version text CHECK (app_version IS NULL OR char_length(app_version) <= 50),
  -- English only (owner decision D-EN, 2026-12-08): always 'en'; kept for forward compatibility.
  locale text CHECK (locale IS NULL OR locale = 'en'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0)
);

COMMENT ON TABLE public.device_push_tokens IS
  'B16: Expo push tokens, one per device installation, owned by one auth user. User-scoped (not tenant-scoped): '
  'tenant_id only narrows which tenant''s notifications reach the device. Self-only RLS; writes via fn_register_push_token.';

CREATE INDEX IF NOT EXISTS idx_device_push_tokens_user ON public.device_push_tokens (user_id, last_seen_at DESC);

DROP TRIGGER IF EXISTS trg_device_push_tokens_updated ON public.device_push_tokens;
CREATE TRIGGER trg_device_push_tokens_updated
  BEFORE UPDATE ON public.device_push_tokens
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.device_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_push_tokens FORCE ROW LEVEL SECURITY;

-- Default privileges in public grant everything to anon/authenticated; take it back and grant only what
-- the self-only policies below need.
REVOKE ALL ON public.device_push_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.device_push_tokens TO authenticated;
GRANT ALL ON public.device_push_tokens TO service_role;

DROP POLICY IF EXISTS "device push tokens self read" ON public.device_push_tokens;
CREATE POLICY "device push tokens self read" ON public.device_push_tokens
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "device push tokens self delete" ON public.device_push_tokens;
CREATE POLICY "device push tokens self delete" ON public.device_push_tokens
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));
-- No INSERT / UPDATE policy: writes go through fn_register_push_token.

-- ---------------------------------------------------------------------------
-- 2. background_jobs (DB-SCHEMA.md §73)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.background_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,          -- null for platform jobs
  property_id uuid REFERENCES public.properties(id) ON DELETE SET NULL,
  job_type text NOT NULL CHECK (job_type ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED')),
  priority smallint NOT NULL DEFAULT 5,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  run_after timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 500),   -- redacted
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT background_jobs_type_idempotency_unique UNIQUE (job_type, idempotency_key)
);

-- QA BWR-6: IF NOT EXISTS keeps a re-apply from failing, but it would also silently keep a
-- background_jobs table created by hand with a different shape. The enqueue trigger below needs the
-- idempotency_key column and a unique (job_type, idempotency_key) for its ON CONFLICT, so fail loudly
-- here instead of at the first notification.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'background_jobs' AND column_name = 'idempotency_key'
  ) OR NOT EXISTS (
    SELECT 1
      FROM pg_index i
     WHERE i.indrelid = 'public.background_jobs'::regclass
       AND i.indisunique
       AND i.indpred IS NULL
       AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
              FROM unnest(i.indkey) k
              JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k)
           = ARRAY['idempotency_key', 'job_type']
  ) THEN
    RAISE EXCEPTION 'public.background_jobs exists without idempotency_key / UNIQUE (job_type, idempotency_key); '
      'reconcile it with 20261208091700 before applying'
      USING ERRCODE = '42P07', HINT = 'BACKGROUND_JOBS_SHAPE_MISMATCH';
  END IF;
END $$;

COMMENT ON TABLE public.background_jobs IS
  'Durable job outbox (DB-SCHEMA §73). Service role only: RLS forced with no policies. Claimed with '
  'fn_claim_background_jobs (FOR UPDATE SKIP LOCKED), finished with fn_finish_background_job(s).';

CREATE INDEX IF NOT EXISTS idx_background_jobs_status_run ON public.background_jobs (status, run_after, priority);
CREATE INDEX IF NOT EXISTS idx_background_jobs_pending_type ON public.background_jobs (job_type, priority, run_after)
  WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_background_jobs_finished ON public.background_jobs (completed_at)
  WHERE status IN ('COMPLETED', 'CANCELLED');

ALTER TABLE public.background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.background_jobs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.background_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.background_jobs TO service_role;
-- No policies: anon/authenticated have neither privileges nor rows.

-- ---------------------------------------------------------------------------
-- 3. Mobile RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_register_push_token(
  p_expo_push_token text,
  p_platform text,
  p_device_id text DEFAULT NULL,
  p_tenant_id uuid DEFAULT NULL,
  p_app_version text DEFAULT NULL,
  p_locale text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_token text := btrim(COALESCE(p_expo_push_token, ''));
  v_platform text := lower(btrim(COALESCE(p_platform, '')));
  v_device text := NULLIF(left(btrim(COALESCE(p_device_id, '')), 200), '');
  v_version text := NULLIF(left(btrim(COALESCE(p_app_version, '')), 50), '');
  -- English only (owner decision D-EN, 2026-12-08): every app surface and every push is English and
  -- there is no server-side localization. p_locale stays in the signature so older app builds keep
  -- working, but whatever they send is ignored and 'en' is stored.
  v_locale text := 'en';
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to continue' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  IF char_length(v_token) > 255 OR v_token !~ '^Expo(nent)?PushToken\[.+\]$' THEN
    RAISE EXCEPTION 'This device could not be registered for notifications.'
      USING ERRCODE = '22023', HINT = 'PUSH_TOKEN_INVALID';
  END IF;

  IF v_platform NOT IN ('ios', 'android') THEN
    RAISE EXCEPTION 'Unsupported device platform.' USING ERRCODE = '22023', HINT = 'PUSH_PLATFORM_INVALID';
  END IF;

  IF p_tenant_id IS NOT NULL AND NOT public.is_tenant_member(v_uid, p_tenant_id) THEN
    RAISE EXCEPTION 'You are not a member of this workspace.'
      USING ERRCODE = '42501', HINT = 'PUSH_TENANT_FORBIDDEN';
  END IF;

  -- One device, one user: a token registered by someone else is re-assigned to the caller (the device is
  -- now signed in as the caller, so the previous user must stop receiving pushes on it).
  -- Accepted risk (review 2026-12-07): someone who learns another device's token could claim it. They
  -- gain no access to the victim's notifications (pushes go to the device, not to the claimer); the
  -- victim's device would get the claimer's pushes and miss its own until the app's next start, which
  -- re-registers and claims the token back. Requiring a matching device_id would not help, as it is
  -- client-supplied too. Tokens are never returned to other users (self-only RLS).
  INSERT INTO public.device_push_tokens AS t
    (user_id, tenant_id, expo_push_token, platform, device_id, app_version, locale, last_seen_at, failure_count)
  VALUES
    (v_uid, p_tenant_id, v_token, v_platform, v_device, v_version, v_locale, now(), 0)
  ON CONFLICT (expo_push_token) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        tenant_id = EXCLUDED.tenant_id,
        platform = EXCLUDED.platform,
        device_id = EXCLUDED.device_id,
        app_version = EXCLUDED.app_version,
        locale = EXCLUDED.locale,
        last_seen_at = now(),
        updated_at = now(),
        failure_count = 0
  RETURNING t.id INTO v_id;

  -- The same installation rotated its token: drop the caller's stale token(s) for that installation.
  IF v_device IS NOT NULL THEN
    DELETE FROM public.device_push_tokens
     WHERE user_id = v_uid AND device_id = v_device AND id <> v_id;
  END IF;

  -- Bound fan-out: keep this token plus the caller's 9 most recently seen others (10 devices). The
  -- current row is excluded explicitly, so a last_seen_at tie can never evict the token just registered.
  DELETE FROM public.device_push_tokens d
   WHERE d.user_id = v_uid
     AND d.id IN (
       SELECT x.id FROM public.device_push_tokens x
        WHERE x.user_id = v_uid AND x.id <> v_id
        ORDER BY x.last_seen_at DESC, x.id
        OFFSET 9
     );

  RETURN v_id;
END $$;

COMMENT ON FUNCTION public.fn_register_push_token(text, text, text, uuid, text, text) IS
  'B16: upsert the caller''s Expo push token (re-assigns a token from another user), refresh last_seen_at, '
  'reset failure_count. Call after login, on app start and on workspace switch.';

REVOKE ALL ON FUNCTION public.fn_register_push_token(text, text, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_register_push_token(text, text, text, uuid, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_unregister_push_token(p_expo_push_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to continue' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  -- Only the caller's own row; unknown or someone else's token is a silent no-op (idempotent, no oracle).
  DELETE FROM public.device_push_tokens
   WHERE expo_push_token = btrim(COALESCE(p_expo_push_token, '')) AND user_id = v_uid;
END $$;

COMMENT ON FUNCTION public.fn_unregister_push_token(text) IS
  'B16: delete the caller''s own push token. Idempotent. Mobile calls it before auth.signOut().';

REVOKE ALL ON FUNCTION public.fn_unregister_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_unregister_push_token(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Worker RPCs (service_role only)
-- ---------------------------------------------------------------------------

-- A PROCESSING job whose lease is older than this belongs to a crashed worker and may be re-claimed.
-- Must stay well above the Edge Function wall-clock limit.
CREATE OR REPLACE FUNCTION public.fn_background_job_lease() RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$ SELECT interval '10 minutes' $$;

REVOKE ALL ON FUNCTION public.fn_background_job_lease() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_background_job_lease() TO service_role;

CREATE OR REPLACE FUNCTION public.fn_claim_background_jobs(
  p_job_type text,
  p_limit integer,
  p_worker text
)
RETURNS SETOF public.background_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
  v_worker text := left(COALESCE(NULLIF(btrim(p_worker), ''), 'worker'), 100);
BEGIN
  IF p_job_type IS NULL OR btrim(p_job_type) = '' THEN
    RAISE EXCEPTION 'Job type is required.' USING ERRCODE = '22023', HINT = 'JOB_TYPE_REQUIRED';
  END IF;

  -- Crashed leases with no attempts left: dead-letter instead of retrying forever.
  UPDATE public.background_jobs
     SET status = 'DEAD_LETTER', locked_at = NULL, locked_by = NULL, completed_at = now(),
         last_error = COALESCE(last_error, 'lease expired on the final attempt')
   WHERE job_type = p_job_type
     AND status = 'PROCESSING'
     AND locked_at < now() - public.fn_background_job_lease()
     AND attempt_count >= max_attempts;

  RETURN QUERY
  WITH picked AS (
    SELECT j.id
      FROM public.background_jobs j
     WHERE j.job_type = p_job_type
       AND (   (j.status = 'PENDING' AND j.run_after <= now())
            OR (j.status = 'PROCESSING' AND j.locked_at < now() - public.fn_background_job_lease()))
     ORDER BY j.priority, j.run_after
     LIMIT v_limit
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.background_jobs b
     SET status = 'PROCESSING',
         locked_at = now(),
         locked_by = v_worker,
         attempt_count = b.attempt_count + 1
    FROM picked
   WHERE b.id = picked.id
  RETURNING b.*;
END $$;

COMMENT ON FUNCTION public.fn_claim_background_jobs(text, integer, text) IS
  'Claims up to p_limit (1..500) due jobs of one type with FOR UPDATE SKIP LOCKED; also re-claims expired '
  'leases. Sets PROCESSING, locked_at, locked_by, attempt_count + 1.';

REVOKE ALL ON FUNCTION public.fn_claim_background_jobs(text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_claim_background_jobs(text, integer, text) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_finish_background_job(
  p_job_id uuid,
  p_status text,
  p_error text,
  p_retry_after_seconds integer DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  j public.background_jobs;
  v_status text := upper(btrim(COALESCE(p_status, '')));
  -- Redacted: push tokens never land in last_error; at most 500 chars.
  v_error text := NULLIF(left(regexp_replace(COALESCE(p_error, ''),
                                             'Expo(nent)?PushToken\[[^]]*\]', 'ExpoPushToken[redacted]', 'g'),
                              500), '');
  v_delay integer;
BEGIN
  IF v_status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Unsupported job status.' USING ERRCODE = '22023', HINT = 'JOB_STATUS_INVALID';
  END IF;

  SELECT * INTO j FROM public.background_jobs WHERE id = p_job_id FOR UPDATE;
  -- Missing, or already finished by an earlier call: nothing to do (idempotent).
  IF NOT FOUND OR j.status <> 'PROCESSING' THEN
    RETURN;
  END IF;

  IF v_status IN ('COMPLETED', 'CANCELLED') THEN
    UPDATE public.background_jobs
       SET status = v_status, completed_at = now(), locked_at = NULL, locked_by = NULL, last_error = v_error
     WHERE id = j.id;
  ELSIF j.attempt_count < j.max_attempts THEN
    -- Default backoff 60 * 2^attempt seconds; always between 1 second and 1 day.
    v_delay := LEAST(GREATEST(COALESCE(p_retry_after_seconds,
                                       (60 * power(2, LEAST(j.attempt_count, 10)))::integer), 1), 86400);
    UPDATE public.background_jobs
       SET status = 'PENDING', run_after = now() + make_interval(secs => v_delay),
           locked_at = NULL, locked_by = NULL, last_error = v_error
     WHERE id = j.id;
  ELSE
    UPDATE public.background_jobs
       SET status = 'DEAD_LETTER', completed_at = now(), locked_at = NULL, locked_by = NULL,
           last_error = v_error
     WHERE id = j.id;
  END IF;
END $$;

COMMENT ON FUNCTION public.fn_finish_background_job(uuid, text, text, integer) IS
  'Finishes a PROCESSING job: COMPLETED | CANCELLED, or FAILED -> PENDING with backoff while attempts remain, '
  'else DEAD_LETTER. No-op for a job that is not PROCESSING. p_error is redacted to 500 chars.';

REVOKE ALL ON FUNCTION public.fn_finish_background_job(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_finish_background_job(uuid, text, text, integer) TO service_role;

-- Batch form for workers that finish hundreds of jobs per run (one round trip instead of one per job).
-- p_results: [{ "id": uuid, "status": text, "error": text|null, "retry_after_seconds": int|null }, ...]
CREATE OR REPLACE FUNCTION public.fn_finish_background_jobs(p_results jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r jsonb;
  v_count integer := 0;
BEGIN
  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array' OR jsonb_array_length(p_results) > 1000 THEN
    RAISE EXCEPTION 'Results must be an array of at most 1000 items.'
      USING ERRCODE = '22023', HINT = 'JOB_RESULTS_INVALID';
  END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(p_results) LOOP
    IF jsonb_typeof(r) <> 'object'
       OR COALESCE(r->>'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Each result needs a job id.' USING ERRCODE = '22023', HINT = 'JOB_RESULTS_INVALID';
    END IF;
    PERFORM public.fn_finish_background_job(
      (r->>'id')::uuid,
      r->>'status',
      r->>'error',
      CASE WHEN jsonb_typeof(r->'retry_after_seconds') = 'number'
           THEN LEAST(GREATEST((r->>'retry_after_seconds')::numeric, 0), 86400)::integer END
    );
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.fn_finish_background_jobs(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_finish_background_jobs(jsonb) TO service_role;

-- Everything push-dispatch needs for a batch of notifications, in one round trip:
-- the row, whether the recipient may read it (same rule as "notifications recipient read"), the
-- recipient's unread badge count (capped at 100) and their tenant-matched tokens.
-- The badge counts the row's tenant only: a mobile device is registered for ONE tenant (the active
-- workspace) and sets its icon badge to that tenant's unread count, so a second tenant's unread rows
-- must not leak into the APNs badge (it would show a number the app's bell can never clear).
CREATE OR REPLACE FUNCTION public.fn_push_dispatch_payloads(p_notification_ids uuid[])
RETURNS TABLE (
  notification_id uuid,
  tenant_id uuid,
  property_id uuid,
  recipient_user_id uuid,
  event_type text,
  template_key text,
  payload jsonb,
  is_read boolean,
  is_readable boolean,
  unread_count integer,
  tokens text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT n.id,
         n.tenant_id,
         n.property_id,
         n.recipient_user_id,
         n.event_type,
         n.template_key,
         n.payload,
         n.read_at IS NOT NULL,
         (n.event_type IN ('KYC_APPROVED', 'KYC_REJECTED') OR k.verified),
         (SELECT count(*)::integer FROM (
            SELECT 1 FROM public.notifications u
             WHERE u.recipient_user_id = n.recipient_user_id
               AND u.tenant_id = n.tenant_id
               AND u.channel = 'IN_APP'
               AND u.read_at IS NULL
               AND (k.verified OR u.event_type IN ('KYC_APPROVED', 'KYC_REJECTED'))
             LIMIT 100) c),
         COALESCE((SELECT array_agg(t.expo_push_token ORDER BY t.last_seen_at DESC)
                     FROM public.device_push_tokens t
                    WHERE t.user_id = n.recipient_user_id
                      AND (t.tenant_id IS NULL OR t.tenant_id = n.tenant_id)), '{}'::text[])
    FROM public.notifications n
   CROSS JOIN LATERAL (SELECT public.is_student_kyc_verified(n.recipient_user_id) AS verified) k
   WHERE n.id = ANY (p_notification_ids)
     AND n.channel = 'IN_APP'
     AND n.recipient_user_id IS NOT NULL
   LIMIT 500;
$$;

REVOKE ALL ON FUNCTION public.fn_push_dispatch_payloads(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_push_dispatch_payloads(uuid[]) TO service_role;

-- Non-DeviceNotRegistered ticket errors: bump failure_count, delete tokens that reached p_prune_after.
-- Returns the number of tokens deleted.
CREATE OR REPLACE FUNCTION public.fn_record_push_token_failures(p_tokens text[], p_prune_after integer DEFAULT 5)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pruned integer;
BEGIN
  IF p_tokens IS NULL OR cardinality(p_tokens) = 0 THEN
    RETURN 0;
  END IF;
  UPDATE public.device_push_tokens
     SET failure_count = failure_count + 1
   WHERE expo_push_token = ANY (p_tokens);
  DELETE FROM public.device_push_tokens
   WHERE expo_push_token = ANY (p_tokens)
     AND failure_count >= GREATEST(COALESCE(p_prune_after, 5), 1);
  GET DIAGNOSTICS v_pruned = ROW_COUNT;
  RETURN v_pruned;
END $$;

REVOKE ALL ON FUNCTION public.fn_record_push_token_failures(text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_record_push_token_failures(text[], integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Enqueue trigger on notifications
-- ---------------------------------------------------------------------------
-- (Function body redefined by 20261208092000_notification_preferences_and_gate_escalation.sql: push
-- category mutes from notification_preferences, never for critical gate events. Trigger unchanged.)
CREATE OR REPLACE FUNCTION public.fn_enqueue_push_for_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Statement-level with a transition table (not FOR EACH ROW): a notice broadcast inserts thousands of
  -- rows in one statement, and this keeps it to one INSERT ... SELECT and one exception sub-transaction.
  WITH candidates AS MATERIALIZED (
    -- 1. Unread IN_APP rows whose recipient has a tenant-matched token (cheap, indexed): most rows stop here.
    SELECT n.id, n.tenant_id, n.property_id, n.recipient_user_id, n.event_type
      FROM new_notifications n
     WHERE n.channel = 'IN_APP'
       AND n.recipient_user_id IS NOT NULL
       AND n.read_at IS NULL
       AND EXISTS (
         SELECT 1 FROM public.device_push_tokens t
          WHERE t.user_id = n.recipient_user_id
            AND (t.tenant_id IS NULL OR t.tenant_id = n.tenant_id))
  )
  -- 3. One job per notification.
  INSERT INTO public.background_jobs (tenant_id, property_id, job_type, payload, priority, idempotency_key)
  SELECT c.tenant_id, c.property_id, 'PUSH_NOTIFICATION',
         jsonb_build_object('notification_id', c.id), 3, 'push:' || c.id::text
    FROM candidates c
   -- 2. Never push what the bell hides ("notifications recipient read" policy).
   WHERE c.event_type IN ('KYC_APPROVED', 'KYC_REJECTED')
      OR public.is_student_kyc_verified(c.recipient_user_id)
  ON CONFLICT (job_type, idempotency_key) DO NOTHING;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- A push problem must never roll back the notification (or the business write that created it).
  RAISE WARNING 'fn_enqueue_push_for_notification: % (%)', SQLERRM, SQLSTATE;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_enqueue_push_for_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  REFERENCING NEW TABLE AS new_notifications
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.fn_enqueue_push_for_notification();

-- ---------------------------------------------------------------------------
-- 6. Scheduling (pg_cron -> pg_net -> push-dispatch), fn_dispatch_notification header pattern
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_invoke_push_dispatch()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_internal text;
BEGIN
  -- Idle minutes cost nothing: only call the Edge Function when a push job is due.
  IF NOT EXISTS (
    SELECT 1 FROM public.background_jobs
     WHERE job_type = 'PUSH_NOTIFICATION'
       AND (   (status = 'PENDING' AND run_after <= now())
            OR (status = 'PROCESSING' AND locked_at < now() - public.fn_background_job_lease()))
  ) THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_internal
    FROM vault.decrypted_secrets
   WHERE name = 'INTERNAL_FUNCTION_SECRET'
   LIMIT 1;

  IF COALESCE(v_internal, '') = '' THEN
    RAISE WARNING 'push-dispatch skipped: INTERNAL_FUNCTION_SECRET is not in Vault';
    RETURN;
  END IF;

  -- Async (pg_net); the long timeout only keeps the response row meaningful for a full batch.
  PERFORM net.http_post(
    url := 'https://umznrrdqduynifpatslb.supabase.co/functions/v1/push-dispatch',
    body := jsonb_build_object('limit', 500),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_vDuiCkZ6_69swy9eH9hk5Q_J8evIefy',
      'x-hostylia-internal', v_internal
    ),
    timeout_milliseconds := 150000
  );
END $$;

COMMENT ON FUNCTION public.fn_invoke_push_dispatch() IS
  'B16: pg_cron entry point (every minute). Calls the push-dispatch Edge Function with the Vault '
  'INTERNAL_FUNCTION_SECRET header, only when a PUSH_NOTIFICATION job is due.';

REVOKE ALL ON FUNCTION public.fn_invoke_push_dispatch() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_cleanup_background_jobs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  -- Bounded per run; DEAD_LETTER rows are kept for review.
  DELETE FROM public.background_jobs
   WHERE id IN (
     SELECT id FROM public.background_jobs
      WHERE status IN ('COMPLETED', 'CANCELLED')
        AND completed_at < now() - interval '7 days'
      LIMIT 20000
   );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END $$;

REVOKE ALL ON FUNCTION public.fn_cleanup_background_jobs() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('push-dispatch', '* * * * *', $cmd$SELECT public.fn_invoke_push_dispatch();$cmd$);
-- 03:00 IST
SELECT cron.schedule('background-jobs-cleanup', '30 21 * * *', $cmd$SELECT public.fn_cleanup_background_jobs();$cmd$);

INSERT INTO public.backend_capabilities (key) VALUES ('B16') ON CONFLICT DO NOTHING;
