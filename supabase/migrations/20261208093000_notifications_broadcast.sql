-- =============================================================================
-- RT1: deliver the in-app notification inbox with Broadcast from Database instead of
-- postgres_changes. Deploy after 20261208092700 (uses schema `private`).
--
-- Problem: public.notifications is in the supabase_realtime publication (REPLICA IDENTITY FULL) and
--   every signed-in web/mobile shell holds a postgres_changes subscription on it
--   (filter recipient_user_id=eq.<uid>). For every WAL event on the table, realtime.apply_rls walks
--   EVERY open subscription and runs one dynamic `EXECUTE format(...)` per subscriber to test the
--   filter, on Realtime's single postgres_changes thread. One notice to a 500-resident property
--   (~1,000 in-app rows plus the external-channel PENDING -> SENT/FAILED updates) times ~5,000 open
--   subscriptions is millions of dynamic statements and minutes of lag for every other realtime
--   stream (gate scans, chat, complaints) in every tenant.
--
-- Fix (Supabase "Broadcast from Database"):
--   1. AFTER INSERT OR UPDATE OF read_at trigger on public.notifications, in-app rows with a recipient
--      only. It calls realtime.send() once per row onto the recipient's PRIVATE topic
--      'user:<recipient_user_id>', event 'notification'. The topic is authorised once, when the
--      client joins, instead of per event per subscriber.
--      Payload is ids only, no PII:  {id, event_type, op, complaint_id?}
--        id           notifications.id
--        event_type   notifications.event_type (e.g. COMPLAINT_RESOLVED)
--        op           'INSERT' | 'UPDATE' (UPDATE = read_at changed: another tab/device read it)
--        complaint_id payload->>'complaint_id' when present and a uuid
--      Clients treat the message only as a "something changed" hint and re-read the row(s) through
--      RLS, exactly as they do today, so a forged or replayed message can never show data.
--      There is no dismissed_at column: dismissing stamps read_at and then deletes the row, so the
--      read_at UPDATE already signals it; the DELETE needs no message.
--   2. SELECT policy on realtime.messages for `authenticated`: a client may join (receive) only its
--      own topic 'user:' || auth.uid(). There is NO INSERT policy, so no client can publish to any
--      private topic (only this SECURITY DEFINER trigger, owner postgres, which bypasses RLS).
--   3. Capability 'RT1' so web (src/lib/notifications.ts) and mobile switch from postgres_changes to
--      the private broadcast channel only once this is live.
--
-- NOT done here on purpose (owner step, after BOTH the web and the mobile builds that use RT1 are
-- live and old mobile builds have aged out, because older clients still bind postgres_changes):
--     ALTER PUBLICATION supabase_realtime DROP TABLE public.notifications;
--     ALTER TABLE public.notifications REPLICA IDENTITY DEFAULT;
--
-- Idempotent: CREATE OR REPLACE / DROP ... IF EXISTS / ON CONFLICT DO NOTHING.
-- =============================================================================

CREATE OR REPLACE FUNCTION private.fn_notifications_broadcast()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_complaint_id text;
BEGIN
  -- Caller check: this function only does anything when fired by trg_notifications_broadcast
  -- (a RETURNS trigger function cannot be called directly at all; EXECUTE is revoked anyway).
  IF TG_TABLE_SCHEMA <> 'public' OR TG_TABLE_NAME <> 'notifications' OR TG_LEVEL <> 'ROW' THEN
    RETURN NULL;
  END IF;

  IF NEW.channel IS DISTINCT FROM 'IN_APP' OR NEW.recipient_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- UPDATE OF read_at also fires when read_at is in the SET list but unchanged.
  IF TG_OP = 'UPDATE' AND OLD.read_at IS NOT DISTINCT FROM NEW.read_at THEN
    RETURN NULL;
  END IF;

  v_complaint_id := NEW.payload ->> 'complaint_id';
  IF v_complaint_id IS NOT NULL
     AND v_complaint_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_complaint_id := NULL;
  END IF;

  -- Never fail or roll back the notification write because of realtime. realtime.send already wraps
  -- its INSERT in its own BEGIN ... EXCEPTION WHEN OTHERS -> RAISE WARNING, so no extra exception
  -- block (= one more savepoint/subxid per row during large notice fan-outs) is opened here. The
  -- only failure that handler cannot cover is realtime.send itself being absent (e.g. a bare local
  -- Postgres without the realtime schema); that is a cheap catalog-cache lookup, not a savepoint.
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
    RETURN NULL;
  END IF;

  PERFORM realtime.send(
    jsonb_strip_nulls(jsonb_build_object(
      'id', NEW.id,
      'event_type', NEW.event_type,
      'op', TG_OP,
      'complaint_id', v_complaint_id
    )),
    'notification',
    'user:' || NEW.recipient_user_id::text,
    true
  );

  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION private.fn_notifications_broadcast() IS
  'RT1: AFTER INSERT/UPDATE OF read_at on notifications (IN_APP) -> realtime.send ids-only payload to private topic user:<recipient_user_id>, event notification.';

REVOKE ALL ON FUNCTION private.fn_notifications_broadcast() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_notifications_broadcast ON public.notifications;
CREATE TRIGGER trg_notifications_broadcast
  AFTER INSERT OR UPDATE OF read_at ON public.notifications
  FOR EACH ROW
  WHEN (NEW.channel = 'IN_APP' AND NEW.recipient_user_id IS NOT NULL)
  EXECUTE FUNCTION private.fn_notifications_broadcast();

-- Receive-only, own topic only. realtime.topic() is the topic being joined/read; auth.uid() is the
-- joining user's JWT subject. Wrapped in SELECT so they are evaluated once per statement.
DROP POLICY IF EXISTS "rt1 user inbox topic receive" ON realtime.messages;
CREATE POLICY "rt1 user inbox topic receive" ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) = 'user:' || (SELECT auth.uid())::text
  );

INSERT INTO public.backend_capabilities (key) VALUES ('RT1') ON CONFLICT DO NOTHING;
