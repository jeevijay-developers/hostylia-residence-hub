-- =============================================================================
-- B23 (Mobile v2 backend contract, owner decision D-ADMIN-GATE, 2026-12-08):
-- notification preferences + Hostel Admin gate alerts (fallback, escalation, opt-in).
--
-- Owner decision (binding): Wardens are the actors for gate passes and late returns and keep getting every
-- GATE_PASS_REQUESTED / LATE_ENTRY. Hostel Admins are accountable and get:
--   (a) FALLBACK   the same GATE_PASS_REQUESTED / LATE_ENTRY rows, immediately, when the property has no
--                  warden who can act on it (no active, unrevoked, not-suspended WARDEN assignment whose
--                  property / block scope covers the pass or event and whose gate permission is not
--                  switched off);
--   (b) ESCALATION one GATE_PASS_ESCALATED row per pass (and admin) when a pass is still pending after the
--                  property's threshold (properties.gate_pass_escalation_minutes, default 30), or earlier
--                  when the student is due to leave inside that window. Late returns already escalate via
--                  GATE_PASS_OVERDUE (fn_scan_overdue_gate_passes, unchanged);
--   (c) OPT-IN     notification_preferences lets an admin ask for "every gate pass request" and "every late
--                  return", and lets ANY user mute PUSH per category (gate, fees, complaints, notices, chat,
--                  general). Critical safety events can never be muted: GATE_EVENT (a parent's child out /
--                  in / late), GATE_PASS_OVERDUE and GATE_PASS_ESCALATED. Muting only affects push; the
--                  in-app row (bell / inbox) is always written.
--
-- What this migration does (apply order: after 20261208091900; every object it replaces exists by then):
--   1. properties.gate_pass_escalation_minutes (nullable, 5..720; NULL = 30).
--   2. notification_preferences: one row per (tenant, user). Self-only SELECT; writes only through
--      fn_update_notification_preferences (validated). RLS enabled + forced.
--   3. Pure helpers: fn_notification_push_category (same rule as push-dispatch channelFor and mobile
--      channels.ts, contract section 1.4), fn_notification_push_categories, fn_is_critical_notification.
--   4. Recipient helpers: fn_gate_warden_actor_exists, fn_gate_admin_ids, fn_notification_opt_in.
--   5. RPCs (authenticated): fn_get_notification_preferences / fn_update_notification_preferences.
--   6. GATE_PASS_REQUESTED recipients (fn_notify_wardens_gate_pass_request, live trigger
--      trg_gate_passes_notify_wardens_ins/_upd): wardens as before (now also revoked_at IS NULL) + admins on
--      fallback or opt-in. One row per user (a user who is both warden and admin gets one row).
--   7. LATE_ENTRY recipients (fn_notify_gate_event, B1.2 in 20261208090300): same rule.
--   8. gate_pass_escalations ledger (idempotency per pass) + fn_scan_gate_pass_escalations (bounded,
--      idempotent) + cron 'gate-pass-escalation-scan' every 5 minutes + a trigger that marks the
--      escalation (and its unread notifications) resolved once the pass is decided / cancelled.
--   9. B16 push enqueue (fn_enqueue_push_for_notification, 20261208091700) honours push mutes, never for
--      critical events.
--  10. backend_capabilities 'B23'.
--
-- Error convention (contract section 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- Every notification trigger body is wrapped in BEGIN ... EXCEPTION WHEN OTHERS THEN RAISE WARNING, so a
-- notification problem never fails or rolls back the gate pass / gate event write.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Per-property escalation threshold
-- ---------------------------------------------------------------------------
ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS gate_pass_escalation_minutes smallint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.properties'::regclass
       AND conname = 'properties_gate_pass_escalation_minutes_range'
  ) THEN
    ALTER TABLE public.properties
      ADD CONSTRAINT properties_gate_pass_escalation_minutes_range
      CHECK (gate_pass_escalation_minutes IS NULL OR gate_pass_escalation_minutes BETWEEN 5 AND 720);
  END IF;
END $$;

COMMENT ON COLUMN public.properties.gate_pass_escalation_minutes IS
  'D-ADMIN-GATE: minutes a gate pass may stay pending before Hostel Admins get GATE_PASS_ESCALATED '
  '(5..720; NULL = 30). Escalation is earlier when the planned out time is closer than this.';

-- ---------------------------------------------------------------------------
-- 2. notification_preferences
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Admin opt-ins (D-ADMIN-GATE c). Honoured only while the user holds an active HOSTEL_ADMIN assignment.
  gate_pass_requests_all boolean NOT NULL DEFAULT false,
  late_returns_all boolean NOT NULL DEFAULT false,
  -- Push categories (Android channel ids, contract section 1.4) whose PUSH is muted for this tenant.
  push_muted_categories text[] NOT NULL DEFAULT '{}'::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_tenant_user_unique UNIQUE (tenant_id, user_id),
  CONSTRAINT notification_preferences_categories_valid CHECK (
    push_muted_categories <@ ARRAY['gate', 'fees', 'complaints', 'notices', 'chat', 'general']::text[]
    AND cardinality(push_muted_categories) <= 6
  )
);

COMMENT ON TABLE public.notification_preferences IS
  'D-ADMIN-GATE / B23: per (tenant, user) notification settings: admin gate opt-ins and push category mutes. '
  'Self-only SELECT; written only through fn_update_notification_preferences. Critical gate events ignore mutes.';

CREATE INDEX IF NOT EXISTS idx_notification_preferences_user ON public.notification_preferences (user_id);

DROP TRIGGER IF EXISTS trg_notification_preferences_updated ON public.notification_preferences;
CREATE TRIGGER trg_notification_preferences_updated
  BEFORE UPDATE ON public.notification_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences FORCE ROW LEVEL SECURITY;

-- Default privileges in public grant everything to anon/authenticated; take it back, then grant only SELECT
-- (writes go through the validating RPC, like device_push_tokens).
REVOKE ALL ON public.notification_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notification_preferences TO authenticated;
GRANT ALL ON public.notification_preferences TO service_role;

DROP POLICY IF EXISTS "notification preferences self read" ON public.notification_preferences;
CREATE POLICY "notification preferences self read" ON public.notification_preferences
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
-- No INSERT / UPDATE / DELETE policy.

-- ---------------------------------------------------------------------------
-- 3. Pure helpers
-- ---------------------------------------------------------------------------

-- Contract section 1.4: the push category (= Android channel id) of an event type. Must stay identical to
-- push-dispatch channelFor() and mobile src/features/push/channels.ts channelForEvent().
CREATE OR REPLACE FUNCTION public.fn_notification_push_category(p_event_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_event_type LIKE 'GATE\_%' OR p_event_type IN ('LATE_ENTRY', 'VISITOR_GATE') THEN 'gate'
    WHEN p_event_type LIKE 'FEE\_%' OR p_event_type LIKE 'PAYMENT\_%' OR p_event_type LIKE 'REFUND\_%' THEN 'fees'
    WHEN p_event_type LIKE 'COMPLAINT\_%' THEN 'complaints'
    WHEN p_event_type LIKE 'NOTICE\_%' THEN 'notices'
    WHEN p_event_type LIKE 'CHAT\_%' THEN 'chat'
    ELSE 'general'
  END
$$;

CREATE OR REPLACE FUNCTION public.fn_notification_push_categories()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$ SELECT ARRAY['gate', 'fees', 'complaints', 'notices', 'chat', 'general']::text[] $$;

-- Safety events whose push can never be muted (D-ADMIN-GATE c). GATE_EVENT is only ever written for
-- parents (B1.2: child left / is back / returned late).
CREATE OR REPLACE FUNCTION public.fn_is_critical_notification(p_event_type text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$ SELECT coalesce(p_event_type IN ('GATE_EVENT', 'GATE_PASS_OVERDUE', 'GATE_PASS_ESCALATED'), false) $$;

REVOKE ALL ON FUNCTION public.fn_notification_push_category(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_notification_push_categories() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_is_critical_notification(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_notification_push_category(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_notification_push_categories() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_critical_notification(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Recipient helpers (internal: SECURITY DEFINER, not callable by clients)
-- ---------------------------------------------------------------------------

-- Is there at least one warden who can act on this property / block?
--   * WARDEN assignment of the tenant, is_active, revoked_at IS NULL (an invite not yet accepted is
--     is_active = false and does not count);
--   * scope covers it: property NULL or equal; block NULL or equal. A pass / event without a block is
--     covered only by a property-wide warden, exactly like has_operational_permission_scope, which
--     fn_decide_gate_pass and the gp_warden_update policy use;
--   * the gate permission (p_permission: 'gate_passes_edit' to decide a pass, 'gate_passes_view' to follow
--     up a late return) is not switched off (Feature Access writes 'false'; both keys are warden defaults);
--   * the person's profile is not SUSPENDED / DISABLED.
CREATE OR REPLACE FUNCTION public.fn_gate_warden_actor_exists(
  p_tenant_id uuid,
  p_property_id uuid,
  p_block_id uuid,
  p_permission text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.tenant_id = p_tenant_id
       AND ra.role = 'WARDEN'::app_role
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND ra.user_id IS NOT NULL
       AND (ra.property_id IS NULL OR ra.property_id = p_property_id)
       AND (ra.block_id IS NULL OR ra.block_id = p_block_id)
       AND (ra.permissions ->> p_permission) IS DISTINCT FROM 'false'
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles pr
          WHERE pr.id = ra.user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
  )
$$;

-- Active, unrevoked Hostel Admins covering a property (property NULL = whole tenant), not suspended.
CREATE OR REPLACE FUNCTION public.fn_gate_admin_ids(p_tenant_id uuid, p_property_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT ra.user_id
    FROM public.role_assignments ra
   WHERE ra.tenant_id = p_tenant_id
     AND ra.role = 'HOSTEL_ADMIN'::app_role
     AND ra.is_active = true
     AND ra.revoked_at IS NULL
     AND ra.user_id IS NOT NULL
     AND (ra.property_id IS NULL OR ra.property_id = p_property_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles pr
        WHERE pr.id = ra.user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
$$;

-- Has p_user opted into p_kind ('gate_pass_requests_all' | 'late_returns_all') in p_tenant?
-- The admin requirement is applied by the callers (they only ever ask about admins).
CREATE OR REPLACE FUNCTION public.fn_notification_opt_in(p_user_id uuid, p_tenant_id uuid, p_kind text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce((
    SELECT CASE p_kind
             WHEN 'gate_pass_requests_all' THEN np.gate_pass_requests_all
             WHEN 'late_returns_all' THEN np.late_returns_all
             ELSE false
           END
      FROM public.notification_preferences np
     WHERE np.user_id = p_user_id AND np.tenant_id = p_tenant_id
  ), false)
$$;

REVOKE ALL ON FUNCTION public.fn_gate_warden_actor_exists(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_gate_admin_ids(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notification_opt_in(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_gate_warden_actor_exists(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_gate_admin_ids(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_notification_opt_in(uuid, uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Preference RPCs (authenticated, self only)
-- ---------------------------------------------------------------------------

-- The tenant the caller's preferences belong to. p_tenant_id given: the caller must belong to it (staff
-- membership / assignment, a linked guardian account or their own student record). NULL: the caller's
-- most recent workspace (staff assignment, then membership, then guardian, then student), so the web, which
-- has no workspace switcher for parents, can still read and write the right row.
CREATE OR REPLACE FUNCTION public.fn_notification_preferences_tenant(p_user_id uuid, p_tenant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant uuid;
BEGIN
  IF p_tenant_id IS NOT NULL THEN
    IF public.is_tenant_member(p_user_id, p_tenant_id)
       OR EXISTS (SELECT 1 FROM public.guardians g
                   WHERE g.profile_id = p_user_id AND g.tenant_id = p_tenant_id AND g.deleted_at IS NULL)
       OR EXISTS (SELECT 1 FROM public.students s
                   WHERE s.profile_id = p_user_id AND s.tenant_id = p_tenant_id AND s.deleted_at IS NULL) THEN
      RETURN p_tenant_id;
    END IF;
    RAISE EXCEPTION 'You are not a member of this workspace.'
      USING ERRCODE = '42501', HINT = 'PREFS_TENANT_FORBIDDEN';
  END IF;

  SELECT ra.tenant_id INTO v_tenant
    FROM public.role_assignments ra
   WHERE ra.user_id = p_user_id AND ra.is_active = true AND ra.revoked_at IS NULL
   ORDER BY ra.granted_at DESC
   LIMIT 1;
  IF v_tenant IS NULL THEN
    SELECT m.tenant_id INTO v_tenant
      FROM public.tenant_memberships m
     WHERE m.user_id = p_user_id AND m.status = 'ACTIVE'
     ORDER BY m.created_at DESC
     LIMIT 1;
  END IF;
  IF v_tenant IS NULL THEN
    SELECT g.tenant_id INTO v_tenant
      FROM public.guardians g
     WHERE g.profile_id = p_user_id AND g.deleted_at IS NULL
     ORDER BY g.created_at DESC
     LIMIT 1;
  END IF;
  IF v_tenant IS NULL THEN
    SELECT s.tenant_id INTO v_tenant
      FROM public.students s
     WHERE s.profile_id = p_user_id AND s.deleted_at IS NULL
     ORDER BY s.created_at DESC
     LIMIT 1;
  END IF;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'No workspace found for this account.' USING ERRCODE = 'P0002', HINT = 'PREFS_NO_WORKSPACE';
  END IF;
  RETURN v_tenant;
END $$;

REVOKE ALL ON FUNCTION public.fn_notification_preferences_tenant(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_notification_preferences_tenant(uuid, uuid) TO service_role;

-- Can p_user opt into the admin gate alerts in p_tenant (an active, unrevoked HOSTEL_ADMIN assignment and a
-- profile that is not SUSPENDED / DISABLED: the same people fn_gate_admin_ids delivers to, so the settings
-- screen never shows an opt-in as on for someone who would not get the alerts).
CREATE OR REPLACE FUNCTION public.fn_can_opt_in_gate_alerts(p_user_id uuid, p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments ra
     WHERE ra.user_id = p_user_id AND ra.tenant_id = p_tenant_id
       AND ra.role = 'HOSTEL_ADMIN'::app_role
       AND ra.is_active = true AND ra.revoked_at IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM public.profiles pr
     WHERE pr.id = p_user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
$$;

REVOKE ALL ON FUNCTION public.fn_can_opt_in_gate_alerts(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_can_opt_in_gate_alerts(uuid, uuid) TO service_role;

-- The JSON both RPCs return. Opt-ins are reported as EFFECTIVE (stored flag AND still an admin), so a
-- former admin's leftover flag never shows as on.
CREATE OR REPLACE FUNCTION public.fn_notification_preferences_json(p_user_id uuid, p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.notification_preferences;
  v_admin boolean := public.fn_can_opt_in_gate_alerts(p_user_id, p_tenant_id);
BEGIN
  SELECT * INTO v_row FROM public.notification_preferences
   WHERE user_id = p_user_id AND tenant_id = p_tenant_id;
  RETURN jsonb_build_object(
    'tenant_id', p_tenant_id,
    'gate_pass_requests_all', v_admin AND coalesce(v_row.gate_pass_requests_all, false),
    'late_returns_all', v_admin AND coalesce(v_row.late_returns_all, false),
    'push_muted_categories', to_jsonb(coalesce(v_row.push_muted_categories, '{}'::text[])),
    'can_opt_in_gate_alerts', v_admin,
    'push_categories', to_jsonb(public.fn_notification_push_categories()),
    'critical_event_types', to_jsonb(ARRAY['GATE_EVENT', 'GATE_PASS_OVERDUE', 'GATE_PASS_ESCALATED']::text[]),
    'gate_escalation_default_minutes', 30,
    'updated_at', v_row.updated_at
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_notification_preferences_json(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_notification_preferences_json(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_get_notification_preferences(p_tenant_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to continue' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  v_tenant := public.fn_notification_preferences_tenant(v_uid, p_tenant_id);
  RETURN public.fn_notification_preferences_json(v_uid, v_tenant);
END $$;

COMMENT ON FUNCTION public.fn_get_notification_preferences(uuid) IS
  'B23: the caller''s notification preferences for p_tenant_id (NULL = most recent workspace). Defaults when no row.';

REVOKE ALL ON FUNCTION public.fn_get_notification_preferences(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_notification_preferences(uuid) TO authenticated, service_role;

-- NULL argument = leave that setting unchanged. Muted categories are validated, de-duplicated and stored in
-- the canonical order. Turning an opt-in ON needs an active HOSTEL_ADMIN assignment in the tenant; turning
-- it OFF is always allowed.
CREATE OR REPLACE FUNCTION public.fn_update_notification_preferences(
  p_tenant_id uuid DEFAULT NULL,
  p_gate_pass_requests_all boolean DEFAULT NULL,
  p_late_returns_all boolean DEFAULT NULL,
  p_push_muted_categories text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_admin boolean;
  v_row public.notification_preferences;
  v_categories text[];
  v_bad text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in again to continue' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  v_tenant := public.fn_notification_preferences_tenant(v_uid, p_tenant_id);
  v_admin := public.fn_can_opt_in_gate_alerts(v_uid, v_tenant);

  IF (p_gate_pass_requests_all IS TRUE OR p_late_returns_all IS TRUE) AND NOT v_admin THEN
    RAISE EXCEPTION 'Only a Hostel Admin can turn on these gate alerts.'
      USING ERRCODE = '42501', HINT = 'PREFS_OPT_IN_FORBIDDEN';
  END IF;

  IF p_push_muted_categories IS NOT NULL THEN
    IF cardinality(p_push_muted_categories) > 20 THEN
      RAISE EXCEPTION 'Too many categories.' USING ERRCODE = '22023', HINT = 'PREFS_CATEGORY_INVALID';
    END IF;
    SELECT c INTO v_bad
      FROM unnest(p_push_muted_categories) AS c
     WHERE c IS NULL OR NOT (c = ANY (public.fn_notification_push_categories()))
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Unknown notification category: %', coalesce(v_bad, 'null')
        USING ERRCODE = '22023', HINT = 'PREFS_CATEGORY_INVALID';
    END IF;
    -- Canonical order, no duplicates.
    SELECT coalesce(array_agg(k ORDER BY o), '{}'::text[]) INTO v_categories
      FROM unnest(public.fn_notification_push_categories()) WITH ORDINALITY AS t(k, o)
     WHERE k = ANY (p_push_muted_categories);
  END IF;

  SELECT * INTO v_row FROM public.notification_preferences
   WHERE user_id = v_uid AND tenant_id = v_tenant
   FOR UPDATE;

  INSERT INTO public.notification_preferences AS np
    (tenant_id, user_id, gate_pass_requests_all, late_returns_all, push_muted_categories)
  VALUES (
    v_tenant, v_uid,
    -- A non-admin's stored flag is always cleared on write (it is ignored anyway).
    v_admin AND coalesce(p_gate_pass_requests_all, v_row.gate_pass_requests_all, false),
    v_admin AND coalesce(p_late_returns_all, v_row.late_returns_all, false),
    coalesce(v_categories, v_row.push_muted_categories, '{}'::text[])
  )
  ON CONFLICT (tenant_id, user_id) DO UPDATE
    SET gate_pass_requests_all = EXCLUDED.gate_pass_requests_all,
        late_returns_all = EXCLUDED.late_returns_all,
        push_muted_categories = EXCLUDED.push_muted_categories;

  RETURN public.fn_notification_preferences_json(v_uid, v_tenant);
END $$;

COMMENT ON FUNCTION public.fn_update_notification_preferences(uuid, boolean, boolean, text[]) IS
  'B23: update the caller''s notification preferences (NULL = unchanged). Opt-ins need HOSTEL_ADMIN '
  '(PREFS_OPT_IN_FORBIDDEN); categories must be gate|fees|complaints|notices|chat|general (PREFS_CATEGORY_INVALID).';

REVOKE ALL ON FUNCTION public.fn_update_notification_preferences(uuid, boolean, boolean, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_update_notification_preferences(uuid, boolean, boolean, text[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. GATE_PASS_REQUESTED: wardens (unchanged audience) + admins on fallback / opt-in
--    (replaces the 20261127090000 body; same triggers, same idempotency key)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_notify_wardens_gate_pass_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student text;
  v_has_actor boolean;
  v_body text;
  r record;
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status IS DISTINCT FROM 'PENDING_WARDEN' THEN RETURN NEW; END IF;
    ELSE
      -- Only the one-off conversion of a legacy PENDING_PARENT pass.
      IF NOT (OLD.status IS NOT DISTINCT FROM 'PENDING_PARENT' AND NEW.status IS NOT DISTINCT FROM 'PENDING_WARDEN') THEN
        RETURN NEW;
      END IF;
    END IF;

    SELECT s.full_name INTO v_student FROM public.students s WHERE s.id = NEW.student_id;
    v_has_actor := public.fn_gate_warden_actor_exists(NEW.tenant_id, NEW.property_id, NEW.block_id, 'gate_passes_edit');
    v_body := coalesce(v_student, 'A student') || ' requested gate pass ' || coalesce(NEW.pass_number, '')
              || CASE WHEN coalesce(NEW.reason, '') <> '' THEN ' - ' || NEW.reason ELSE '' END;

    FOR r IN
      SELECT DISTINCT ON (x.user_id) x.user_id, x.audience, x.reason
        FROM (
          -- Every warden covering the property, any block, whatever their gate permission (the unchanged
          -- web set: awareness, not only the actors; "actor" only decides the admin fallback). Revoked
          -- assignments and SUSPENDED / DISABLED profiles are excluded, like every other staff recipient.
          SELECT ra.user_id, 'WARDEN'::text AS audience, 'WARDEN'::text AS reason,
                 CASE WHEN v_has_actor THEN 0 ELSE 1 END AS prio
            FROM public.role_assignments ra
           WHERE ra.tenant_id = NEW.tenant_id
             AND ra.role = 'WARDEN'::app_role
             AND ra.is_active = true
             AND ra.revoked_at IS NULL
             AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
             AND NOT EXISTS (
               SELECT 1 FROM public.profiles pr
                WHERE pr.id = ra.user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
          UNION ALL
          -- Admins: everyone covering the property when no warden can act, else only those who opted in.
          SELECT a.user_id, 'ADMIN'::text,
                 CASE WHEN v_has_actor THEN 'OPTED_IN' ELSE 'NO_ACTIVE_WARDEN' END,
                 CASE WHEN v_has_actor THEN 1 ELSE 0 END
            FROM public.fn_gate_admin_ids(NEW.tenant_id, NEW.property_id) AS a(user_id)
           WHERE NOT v_has_actor
              OR public.fn_notification_opt_in(a.user_id, NEW.tenant_id, 'gate_pass_requests_all')
        ) x
       WHERE x.user_id IS NOT NULL
       ORDER BY x.user_id, x.prio
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, r.user_id,
        'GATE_PASS_REQUESTED', 'gate_pass_requested',
        jsonb_build_object(
          'title', CASE WHEN r.reason = 'NO_ACTIVE_WARDEN' THEN 'Gate pass needs your approval'
                        ELSE 'New gate pass request' END,
          'body', v_body || CASE WHEN r.reason = 'NO_ACTIVE_WARDEN'
                                 THEN '. No active warden can approve passes here.' ELSE '' END,
          'student_name', v_student,
          'student_id', NEW.student_id,
          'pass_number', NEW.pass_number,
          'gate_pass_id', NEW.id,
          'out_at', NEW.out_at,
          'audience', r.audience,
          'recipient_reason', r.reason
        ),
        'gate_pass_request:' || NEW.id || ':' || r.user_id || ':requested'
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_wardens_gate_pass_request failed for gate pass %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_notify_wardens_gate_pass_request() FROM PUBLIC, anon, authenticated;
-- Triggers trg_gate_passes_notify_wardens_ins / _upd (20261126090000) are unchanged and keep calling it.

-- ---------------------------------------------------------------------------
-- 7. LATE_ENTRY: wardens (unchanged) + admins on fallback / opt-in
--    (replaces the B1 body of 20261208090300; GATE_EVENT / VISITOR_GATE parts are identical)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_notify_gate_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_name text;
  v_pass_number text;
  v_at text;
  v_title text;
  v_body text;
  v_user uuid;
  v_has_actor boolean;
  r record;
  v_visitor_name text;
  v_host uuid;
  v_host_profile uuid;
BEGIN
  BEGIN
    v_at := public.fn_format_property_time(NEW.event_at, NEW.property_id);

    -- ----- B1.2: student movement -----
    IF NEW.student_id IS NOT NULL THEN
      SELECT s.full_name INTO v_student_name FROM public.students s WHERE s.id = NEW.student_id;
      IF NEW.gate_pass_id IS NOT NULL THEN
        SELECT gp.pass_number INTO v_pass_number FROM public.gate_passes gp WHERE gp.id = NEW.gate_pass_id;
      END IF;

      v_title := coalesce(v_student_name, 'Your child') || CASE
                   WHEN NEW.direction = 'OUT' THEN ' left the hostel'
                   WHEN NEW.is_late THEN ' returned late'
                   ELSE ' is back'
                 END;
      v_body := coalesce(v_at, '') || CASE WHEN v_pass_number IS NOT NULL THEN ' · pass ' || v_pass_number ELSE '' END;

      FOR v_user IN
        SELECT DISTINCT g.profile_id
          FROM public.student_guardians sg
          JOIN public.guardians g ON g.id = sg.guardian_id
         WHERE sg.student_id = NEW.student_id
           AND sg.tenant_id = NEW.tenant_id
           AND sg.unlinked_at IS NULL
           AND sg.portal_access_enabled IS TRUE
           AND g.portal_access_enabled IS TRUE
           AND g.deleted_at IS NULL
           AND g.profile_id IS NOT NULL
           AND sg.can_view_gate_events IS TRUE
      LOOP
        PERFORM public.fn_enqueue_in_app_notification(
          NEW.tenant_id, NEW.property_id, v_user,
          'GATE_EVENT', 'gate_event_parent',
          jsonb_build_object(
            'title', v_title,
            'body', v_body,
            'audience', 'PARENT',
            'gate_event_id', NEW.id,
            'gate_pass_id', NEW.gate_pass_id,
            'student_id', NEW.student_id,
            'student_name', v_student_name,
            'direction', NEW.direction,
            'is_late', NEW.is_late,
            'event_at', NEW.event_at,
            'pass_number', v_pass_number
          ),
          'gate_event:' || NEW.id || ':' || v_user
        );
      END LOOP;

      -- Late return -> the wardens covering this property/block (web listPropertyWardenIds rule), plus
      -- the property's admins when no warden can follow it up, or admins who opted in (D-ADMIN-GATE).
      IF NEW.direction = 'IN' AND NEW.is_late THEN
        v_has_actor := public.fn_gate_warden_actor_exists(NEW.tenant_id, NEW.property_id, NEW.block_id, 'gate_passes_view');
        FOR r IN
          SELECT DISTINCT ON (x.user_id) x.user_id, x.audience, x.reason
            FROM (
              SELECT ra.user_id, 'WARDEN'::text AS audience, 'WARDEN'::text AS reason,
                     CASE WHEN v_has_actor THEN 0 ELSE 1 END AS prio
                FROM public.role_assignments ra
               WHERE ra.tenant_id = NEW.tenant_id
                 AND ra.role = 'WARDEN'::app_role
                 AND ra.is_active = true
                 AND ra.revoked_at IS NULL
                 AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
                 AND (CASE WHEN NEW.block_id IS NOT NULL
                           THEN ra.block_id IS NULL OR ra.block_id = NEW.block_id
                           ELSE ra.block_id IS NULL END)
                 AND NOT EXISTS (
                   SELECT 1 FROM public.profiles pr
                    WHERE pr.id = ra.user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
              UNION ALL
              SELECT a.user_id, 'ADMIN'::text,
                     CASE WHEN v_has_actor THEN 'OPTED_IN' ELSE 'NO_ACTIVE_WARDEN' END,
                     CASE WHEN v_has_actor THEN 1 ELSE 0 END
                FROM public.fn_gate_admin_ids(NEW.tenant_id, NEW.property_id) AS a(user_id)
               WHERE NOT v_has_actor
                  OR public.fn_notification_opt_in(a.user_id, NEW.tenant_id, 'late_returns_all')
            ) x
           WHERE x.user_id IS NOT NULL
           ORDER BY x.user_id, x.prio
        LOOP
          PERFORM public.fn_enqueue_in_app_notification(
            NEW.tenant_id, NEW.property_id, r.user_id,
            'LATE_ENTRY', 'late_entry',
            jsonb_build_object(
              'title', 'Late return: ' || coalesce(v_student_name, 'Student'),
              'body', 'Returned at ' || coalesce(v_at, '-')
                      || CASE WHEN r.reason = 'NO_ACTIVE_WARDEN'
                              THEN '. No active warden covers this property.' ELSE '' END,
              'audience', r.audience,
              'recipient_reason', r.reason,
              'gate_event_id', NEW.id,
              'gate_pass_id', NEW.gate_pass_id,
              'student_id', NEW.student_id,
              'student_name', v_student_name,
              'pass_number', v_pass_number,
              'event_at', NEW.event_at
            ),
            'late_entry:' || NEW.id || ':' || r.user_id
          );
        END LOOP;
      END IF;

    -- ----- B1.3: visitor at the gate -> host student -----
    ELSIF NEW.visitor_id IS NOT NULL THEN
      SELECT v.name, v.host_student_id INTO v_visitor_name, v_host
        FROM public.visitors v WHERE v.id = NEW.visitor_id;
      IF v_host IS NOT NULL THEN
        SELECT s.profile_id INTO v_host_profile FROM public.students s WHERE s.id = v_host;
      END IF;
      IF v_host_profile IS NOT NULL THEN
        PERFORM public.fn_enqueue_in_app_notification(
          NEW.tenant_id, NEW.property_id, v_host_profile,
          'VISITOR_GATE', 'visitor_gate',
          jsonb_build_object(
            'title', 'Your visitor ' || coalesce(v_visitor_name, '') ||
                     CASE WHEN NEW.direction = 'IN' THEN ' has arrived' ELSE ' has left' END,
            'body', coalesce(v_at, ''),
            'audience', 'STUDENT',
            'visitor_id', NEW.visitor_id,
            'visitor_name', v_visitor_name,
            -- legacy key kept so pre-B1 bell renderers that read payload.name still work
            'name', v_visitor_name,
            'direction', NEW.direction,
            'gate_event_id', NEW.id,
            'student_id', v_host,
            'event_at', NEW.event_at
          ),
          'visitor_gate:' || NEW.id
        );
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_gate_event failed for gate event %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_notify_gate_event() FROM PUBLIC, anon, authenticated;
-- Trigger trg_gate_events_notify (20261208090300) is unchanged and keeps calling it.

-- ---------------------------------------------------------------------------
-- 8. Escalation: ledger, scan, cron, resolve-on-decision
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gate_pass_escalations (
  -- One row per pass, ever: the idempotency key of the escalation.
  gate_pass_id uuid PRIMARY KEY REFERENCES public.gate_passes(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  threshold_minutes smallint NOT NULL,
  waited_minutes integer NOT NULL CHECK (waited_minutes >= 0),
  recipient_count integer NOT NULL DEFAULT 0 CHECK (recipient_count >= 0),
  escalated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_status text
);

COMMENT ON TABLE public.gate_pass_escalations IS
  'D-ADMIN-GATE / B23: one row per gate pass escalated to Hostel Admins (GATE_PASS_ESCALATED). Written only by '
  'fn_scan_gate_pass_escalations; resolved when the pass leaves PENDING_*. Staff with gate-pass view can read.';

CREATE INDEX IF NOT EXISTS idx_gate_pass_escalations_scope
  ON public.gate_pass_escalations (tenant_id, property_id, escalated_at DESC);
CREATE INDEX IF NOT EXISTS idx_gate_pass_escalations_open
  ON public.gate_pass_escalations (escalated_at) WHERE resolved_at IS NULL;

ALTER TABLE public.gate_pass_escalations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gate_pass_escalations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.gate_pass_escalations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gate_pass_escalations TO authenticated;
GRANT ALL ON public.gate_pass_escalations TO service_role;

DROP POLICY IF EXISTS "gate pass escalations staff read" ON public.gate_pass_escalations;
CREATE POLICY "gate pass escalations staff read" ON public.gate_pass_escalations
  FOR SELECT TO authenticated
  USING (public.can_view_gate_passes((SELECT auth.uid()), tenant_id, property_id));
-- No write policy: rows are written by the SECURITY DEFINER scan and resolve trigger only.

-- The scan reads pending passes by age; keep that cheap whatever the size of gate_passes.
CREATE INDEX IF NOT EXISTS idx_gate_passes_pending_created
  ON public.gate_passes (created_at)
  WHERE status IN ('PENDING_WARDEN', 'PENDING_PARENT') AND deleted_at IS NULL;

-- Due time of a pending pass (minutes from the request):
--   lead = least(threshold, 10)      -- the warden always gets at least this long (or the threshold, if lower)
--   due  = greatest(created + lead, least(created + threshold, out_at - lead))
-- So a pass for later today escalates after the threshold, and a pass for "in 15 minutes" escalates
-- `lead` minutes before departure (never sooner than `lead` after the request).
--
-- Bounded: at most 200 passes per run (every 5 minutes). Skips passes older than 3 days or whose return
-- time has already passed (nothing left to approve; this also keeps a deploy from flooding admins with
-- historical passes). Idempotent: the ledger row (PK gate_pass_id) is inserted first, ON CONFLICT DO
-- NOTHING; the notification key is per (pass, admin). Each pass is re-checked under a row lock (FOR SHARE,
-- which waits for an in-flight decision), so a pass decided while the scan runs is not escalated.
-- No recipient, no ledger row: a pass whose property has no reachable Hostel Admin right now is not
-- selected at all (so such passes can never fill the 200-pass batch and starve others), and a pass whose
-- admins all vanish mid-run rolls its ledger row back. Either way the pass stays eligible and is escalated
-- by the first run after an admin is assigned or reinstated, while it is still pending and in the window.
CREATE OR REPLACE FUNCTION public.fn_scan_gate_pass_escalations()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_admin uuid;
  v_inserted uuid;
  v_waited integer;
  v_out text;
  v_sent integer;
  v_tried integer;
  v_escalated integer := 0;
  v_notified integer := 0;
  v_resolved integer := 0;
  v_no_recipient integer := 0;
  v_id uuid;
BEGIN
  FOR r IN
    SELECT gp.id, gp.tenant_id, gp.property_id, gp.student_id, gp.pass_number, gp.reason,
           gp.out_at, gp.expected_in_at, gp.created_at, s.full_name AS student_name, th.minutes AS threshold
      FROM public.gate_passes gp
      JOIN public.properties p ON p.id = gp.property_id AND p.deleted_at IS NULL
      LEFT JOIN public.students s ON s.id = gp.student_id
     CROSS JOIN LATERAL (SELECT coalesce(p.gate_pass_escalation_minutes, 30)::integer AS minutes) th
     CROSS JOIN LATERAL (SELECT LEAST(th.minutes, 10) AS minutes) ld
     WHERE gp.status IN ('PENDING_WARDEN', 'PENDING_PARENT')
       AND gp.deleted_at IS NULL
       AND gp.created_at > now() - interval '3 days'
       AND gp.expected_in_at > now()
       AND NOT EXISTS (SELECT 1 FROM public.gate_pass_escalations e WHERE e.gate_pass_id = gp.id)
       AND EXISTS (SELECT 1 FROM public.fn_gate_admin_ids(gp.tenant_id, gp.property_id) AS a(user_id))
       AND now() >= GREATEST(
             gp.created_at + make_interval(mins => ld.minutes),
             LEAST(gp.created_at + make_interval(mins => th.minutes),
                   gp.out_at - make_interval(mins => ld.minutes)))
     ORDER BY gp.created_at
     LIMIT 200
  LOOP
    BEGIN
      -- Still pending right now (waits for a concurrent fn_decide_gate_pass, which holds FOR UPDATE).
      PERFORM 1 FROM public.gate_passes
        WHERE id = r.id AND status IN ('PENDING_WARDEN', 'PENDING_PARENT') AND deleted_at IS NULL
        FOR SHARE;
      IF NOT FOUND THEN CONTINUE; END IF;

      v_waited := GREATEST(floor(extract(epoch FROM (now() - r.created_at)) / 60)::integer, 0);
      v_inserted := NULL;
      INSERT INTO public.gate_pass_escalations (gate_pass_id, tenant_id, property_id, threshold_minutes, waited_minutes)
      VALUES (r.id, r.tenant_id, r.property_id, r.threshold, v_waited)
      ON CONFLICT (gate_pass_id) DO NOTHING
      RETURNING gate_pass_id INTO v_inserted;
      IF v_inserted IS NULL THEN CONTINUE; END IF;   -- another run got there first
      v_escalated := v_escalated + 1;

      v_out := public.fn_format_property_time(r.out_at, r.property_id);
      v_sent := 0;
      v_tried := 0;
      FOR v_admin IN SELECT a.user_id FROM public.fn_gate_admin_ids(r.tenant_id, r.property_id) AS a(user_id) LOOP
        v_tried := v_tried + 1;
        v_id := public.fn_enqueue_in_app_notification(
          r.tenant_id, r.property_id, v_admin,
          'GATE_PASS_ESCALATED', 'gate_pass_escalated_admin',
          jsonb_build_object(
            'title', 'Gate pass still waiting: ' || coalesce(r.student_name, 'Student'),
            'body', 'Pass ' || coalesce(r.pass_number, '') || ' has waited ' || v_waited
                    || ' min for a warden. Planned out ' || coalesce(v_out, '-') || '.'
                    || CASE WHEN coalesce(r.reason, '') <> '' THEN ' Reason: ' || r.reason ELSE '' END,
            'audience', 'ADMIN',
            'gate_pass_id', r.id,
            'pass_number', r.pass_number,
            'student_id', r.student_id,
            'student_name', r.student_name,
            'out_at', r.out_at,
            'requested_at', r.created_at,
            'waited_minutes', v_waited,
            'threshold_minutes', r.threshold
          ),
          'gate_pass_escalated:' || r.id || ':' || v_admin
        );
        IF v_id IS NOT NULL THEN
          v_sent := v_sent + 1;
        END IF;
      END LOOP;

      IF v_tried = 0 THEN
        -- Nobody to tell (the admins disappeared between the selection and now): undo this pass's ledger
        -- row so a later run escalates it. Not a warning: the next run simply does not select it.
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_recipient', HINT = 'GATE_ESCALATION_NO_RECIPIENT';
      END IF;
      UPDATE public.gate_pass_escalations SET recipient_count = v_sent WHERE gate_pass_id = r.id;
      v_notified := v_notified + v_sent;
    EXCEPTION
      WHEN raise_exception THEN
        IF SQLERRM = 'no_recipient' THEN
          v_escalated := v_escalated - 1;
          v_no_recipient := v_no_recipient + 1;
        ELSE
          RAISE WARNING 'fn_scan_gate_pass_escalations failed for gate pass %: %', r.id, SQLERRM;
        END IF;
      WHEN OTHERS THEN
      -- This pass's ledger row and notifications roll back together; the next run retries it.
      RAISE WARNING 'fn_scan_gate_pass_escalations failed for gate pass %: %', r.id, SQLERRM;
    END;
  END LOOP;

  -- Belt and braces for the resolve trigger: close escalations whose pass is no longer pending.
  WITH closed AS (
    UPDATE public.gate_pass_escalations e
       SET resolved_at = now(), resolved_status = gp.status
      FROM public.gate_passes gp
     WHERE e.resolved_at IS NULL
       AND gp.id = e.gate_pass_id
       AND (gp.status NOT IN ('PENDING_WARDEN', 'PENDING_PARENT') OR gp.deleted_at IS NOT NULL)
    RETURNING e.gate_pass_id, e.tenant_id
  )
  UPDATE public.notifications n
     SET read_at = coalesce(n.read_at, now()), updated_at = now(),
         payload = n.payload || jsonb_build_object('resolved', true)
    FROM closed c
   WHERE n.tenant_id = c.tenant_id
     AND n.event_type = 'GATE_PASS_ESCALATED'
     AND n.read_at IS NULL
     AND n.payload ->> 'gate_pass_id' = c.gate_pass_id::text;
  GET DIAGNOSTICS v_resolved = ROW_COUNT;

  RETURN jsonb_build_object('escalated', v_escalated, 'notified', v_notified, 'resolved', v_resolved,
                            'no_recipient', v_no_recipient);
END $$;

COMMENT ON FUNCTION public.fn_scan_gate_pass_escalations() IS
  'D-ADMIN-GATE / B23: pg_cron (every 5 min). Escalates pending gate passes past the property threshold to '
  'Hostel Admins (GATE_PASS_ESCALATED), at most 200 per run, once per pass (gate_pass_escalations).';

REVOKE ALL ON FUNCTION public.fn_scan_gate_pass_escalations() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_scan_gate_pass_escalations() TO service_role;

-- The pass was decided / cancelled: close its escalation and clear the admins' unread escalation rows at
-- once (same idea as trg_gate_events_resolve_overdue for GATE_PASS_OVERDUE).
CREATE OR REPLACE FUNCTION public.fn_gate_pass_resolve_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    UPDATE public.gate_pass_escalations
       SET resolved_at = now(), resolved_status = NEW.status
     WHERE gate_pass_id = NEW.id AND resolved_at IS NULL;
    IF FOUND THEN
      UPDATE public.notifications n
         SET read_at = coalesce(n.read_at, now()), updated_at = now(),
             payload = n.payload || jsonb_build_object('resolved', true, 'resolved_status', NEW.status)
       WHERE n.tenant_id = NEW.tenant_id
         AND n.event_type = 'GATE_PASS_ESCALATED'
         AND n.read_at IS NULL
         AND n.payload ->> 'gate_pass_id' = NEW.id::text;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_gate_pass_resolve_escalation failed for gate pass %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_gate_pass_resolve_escalation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gate_passes_resolve_escalation ON public.gate_passes;
CREATE TRIGGER trg_gate_passes_resolve_escalation
  AFTER UPDATE OF status ON public.gate_passes
  FOR EACH ROW
  WHEN (OLD.status IN ('PENDING_WARDEN', 'PENDING_PARENT')
        AND NEW.status NOT IN ('PENDING_WARDEN', 'PENDING_PARENT'))
  EXECUTE FUNCTION public.fn_gate_pass_resolve_escalation();

-- Every 5 minutes (same pattern as gate-overdue-scan / complaint-sla-scan).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gate-pass-escalation-scan') THEN
    PERFORM cron.unschedule('gate-pass-escalation-scan');
  END IF;
  PERFORM cron.schedule('gate-pass-escalation-scan', '*/5 * * * *',
                        $cmd$SELECT public.fn_scan_gate_pass_escalations();$cmd$);
END $$;

-- ---------------------------------------------------------------------------
-- 9. B16 push enqueue honours push mutes (never for critical events)
--    (replaces the 20261208091700 body; trigger trg_notifications_enqueue_push unchanged)
-- ---------------------------------------------------------------------------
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
  -- 4. One job per notification.
  INSERT INTO public.background_jobs (tenant_id, property_id, job_type, payload, priority, idempotency_key)
  SELECT c.tenant_id, c.property_id, 'PUSH_NOTIFICATION',
         jsonb_build_object('notification_id', c.id), 3, 'push:' || c.id::text
    FROM candidates c
   -- 2. Never push what the bell hides ("notifications recipient read" policy).
   WHERE (c.event_type IN ('KYC_APPROVED', 'KYC_REJECTED')
          OR public.is_student_kyc_verified(c.recipient_user_id))
     -- 3. D-ADMIN-GATE: the recipient muted this category's push in this tenant (critical events excepted).
     AND (public.fn_is_critical_notification(c.event_type)
          OR NOT EXISTS (
            SELECT 1 FROM public.notification_preferences np
             WHERE np.user_id = c.recipient_user_id
               AND np.tenant_id = c.tenant_id
               AND public.fn_notification_push_category(c.event_type) = ANY (np.push_muted_categories)))
  ON CONFLICT (job_type, idempotency_key) DO NOTHING;

  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- A push problem must never roll back the notification (or the business write that created it).
  RAISE WARNING 'fn_enqueue_push_for_notification: % (%)', SQLERRM, SQLSTATE;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_enqueue_push_for_notification() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 10. Capability
-- ---------------------------------------------------------------------------
INSERT INTO public.backend_capabilities (key) VALUES ('B23') ON CONFLICT DO NOTHING;
