-- =============================================================================
-- B7 (Mobile v2 backend contract): publish-now support for the publish-notice Edge Function.
--
-- 1. notices.client_request_id uuid + unique (tenant_id, client_request_id) where not null.
--    publish-notice stores the caller's idempotency_key here, looks a replay up by it, and clears it
--    when a CUSTOM notice is abandoned. Without this column every publish fails (PostgREST 42703 /
--    PGRST204 on the replay lookup).
--
-- 2. fn_fanout_notice(p_notice_id) -> jsonb {in_app, sms, whatsapp, email}: the per-notice delivery
--    body of fn_publish_scheduled_notices, extracted unchanged in WHO is told (current residents of the
--    property / the CUSTOM snapshot / live portal-enabled guardian links / active staff scoped to the
--    property) and on WHICH channels. service_role only. It only fans out a notice that is PUBLISHED
--    and not deleted (otherwise it returns zero counts), so it can never deliver a draft.
--    in_app counts rows actually inserted (a duplicate idempotency key counts 0); sms / whatsapp /
--    email count dispatch requests queued.
--
--    Payload change (additive, contract B7 / section 1.1) for every NOTICE_BROADCAST in-app row:
--      { title, body, notice_id, priority, category, audience_type, audience }
--    plus, on STUDENT and PARENT rows, student_id (Phase 6 role-mapping audit, 2026-12-08): the student's
--    own id, or for a parent one linked resident child of this property (by name, then id), so the mobile
--    app opens the notice in that child's parent workspace (contract section 1.1 requires student_id on
--    every PARENT row). A parent's IN_APP row (and so its push) also needs guardians.portal_access_enabled
--    (the account-level switch every parent read policy checks since 20261206100000), so a parent is never
--    pushed a notice they cannot open; SMS / WhatsApp / email recipients are unchanged.
--    audience = the recipient's role for this notice: STUDENT, PARENT, or for staff ADMIN
--    (HOSTEL_ADMIN) > WARDEN > ACCOUNTANT when one person holds several matching roles. SMS / WhatsApp /
--    email template variables stay { title, body }.
--
-- 3. fn_publish_scheduled_notices(): same schedule (pg_cron, 5 min), same selection, same expiry rule;
--    now locks the due rows (FOR UPDATE SKIP LOCKED), only fans out a notice whose SCHEDULED ->
--    PUBLISHED update actually happened, and calls fn_fanout_notice. So a notice published by
--    fn_publish_notice_now and by the cron at the same moment is fanned out once.
--
-- 4. fn_publish_notice_now(p_notice_id) -> jsonb. service_role only (the Edge Function authorizes the
--    caller with can_manage_notices first). Locks the row; publishes and fans out only a notice that is
--    SCHEDULED, not deleted, with publish_at <= now(). An already-expired one goes to EXPIRED (same rule
--    as the cron). Anything else returns { published: false, status }.
--    Success: { published: true, status: 'PUBLISHED', in_app, sms, whatsapp, email }.
--    If this function is missing or fails, the Edge Function leaves the notice SCHEDULED (publish_at
--    <= now()) and the cron delivers it within 5 minutes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Idempotency column
-- -----------------------------------------------------------------------------
ALTER TABLE public.notices ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_notices_tenant_client_request
  ON public.notices (tenant_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

COMMENT ON COLUMN public.notices.client_request_id IS
  'Idempotency key of the publish request that created this notice (publish-notice Edge Function). NULL for web-created notices.';

-- -----------------------------------------------------------------------------
-- 2. fn_fanout_notice
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fanout_notice(p_notice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n         record;
  rec       record;
  v_roles   text[];
  v_base    jsonb;
  v_vars    jsonb;
  v_in_app  integer := 0;
  v_sms     integer := 0;
  v_wa      integer := 0;
  v_email   integer := 0;
BEGIN
  SELECT id, tenant_id, property_id, title, body, priority, category, audience_type, channels
    INTO n
    FROM public.notices
   WHERE id = p_notice_id
     AND status = 'PUBLISHED'
     AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('in_app', 0, 'sms', 0, 'whatsapp', 0, 'email', 0);
  END IF;

  v_base := jsonb_build_object(
    'title', n.title,
    'body', n.body,
    'notice_id', n.id,
    'priority', n.priority,
    'category', n.category,
    'audience_type', n.audience_type
  );
  v_vars := jsonb_build_object('title', n.title, 'body', n.body);

  FOR rec IN
    -- Students: current residents of this property only (moved-out / cancelled students are not told).
    SELECT s.profile_id, s.phone, s.email, 'STUDENT'::text AS audience, s.id AS student_id,
           true AS in_app_ok
      FROM public.students s
     WHERE n.audience_type IN ('ALL', 'STUDENTS')
       AND s.tenant_id = n.tenant_id
       AND s.property_id = n.property_id
       AND s.deleted_at IS NULL
       AND s.status IN ('ACTIVE', 'NOTICE_GIVEN')
    UNION ALL
    -- Custom audience: the students snapshotted into notice_recipients, re-checked now (same property,
    -- not deleted, still a current resident). One row per student (primary key).
    SELECT s.profile_id, s.phone, s.email, 'STUDENT'::text, s.id, true
      FROM public.notice_recipients nr
      JOIN public.students s ON s.id = nr.student_id
     WHERE n.audience_type = 'CUSTOM'
       AND nr.notice_id = n.id
       AND s.tenant_id = n.tenant_id
       AND s.property_id = n.property_id
       AND s.deleted_at IS NULL
       AND s.status IN ('ACTIVE', 'NOTICE_GIVEN')
    UNION ALL
    -- Parents/guardians: only through a live student_guardians link to a current resident of THIS
    -- property, with portal access and notices enabled (never tenant-wide).
    -- One row per guardian contact, as before (GROUP BY = the old DISTINCT); student_id = one linked child;
    -- in_app_ok = the guardian account's portal switch (gates the IN_APP row only).
    SELECT g.profile_id, g.phone, g.email, 'PARENT'::text,
           (array_agg(s.id ORDER BY s.full_name, s.id))[1],
           bool_and(g.portal_access_enabled)
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
      JOIN public.students s ON s.id = sg.student_id
     WHERE n.audience_type IN ('ALL', 'PARENTS')
       AND sg.tenant_id = n.tenant_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled = true
       AND sg.can_view_notices = true
       AND g.tenant_id = n.tenant_id
       AND g.deleted_at IS NULL
       AND s.tenant_id = n.tenant_id
       AND s.property_id = n.property_id
       AND s.deleted_at IS NULL
       AND s.status IN ('ACTIVE', 'NOTICE_GIVEN')
     GROUP BY g.profile_id, g.phone, g.email
  LOOP
    IF rec.profile_id IS NOT NULL AND rec.in_app_ok IS TRUE THEN
      IF public.fn_enqueue_in_app_notification(
           n.tenant_id, n.property_id, rec.profile_id,
           'NOTICE_BROADCAST', 'notice_broadcast',
           v_base || jsonb_build_object('audience', rec.audience, 'student_id', rec.student_id),
           'notice:' || n.id::text || ':' || rec.profile_id::text
         ) IS NOT NULL THEN
        v_in_app := v_in_app + 1;
      END IF;
    END IF;
    IF 'SMS' = ANY(n.channels) AND rec.phone IS NOT NULL THEN
      PERFORM public.fn_dispatch_notification('SMS', 'notice_broadcast',
        jsonb_build_object('phone', rec.phone), v_vars,
        'NOTICE_BROADCAST', n.tenant_id, n.property_id,
        'notice:' || n.id::text || ':sms:' || rec.phone);
      v_sms := v_sms + 1;
    END IF;
    IF 'WHATSAPP' = ANY(n.channels) AND rec.phone IS NOT NULL THEN
      PERFORM public.fn_dispatch_notification('WHATSAPP', 'notice_broadcast',
        jsonb_build_object('phone', rec.phone), v_vars,
        'NOTICE_BROADCAST', n.tenant_id, n.property_id,
        'notice:' || n.id::text || ':wa:' || rec.phone);
      v_wa := v_wa + 1;
    END IF;
    IF 'EMAIL' = ANY(n.channels) AND rec.email IS NOT NULL THEN
      PERFORM public.fn_dispatch_notification('EMAIL', 'notice_broadcast',
        jsonb_build_object('email', rec.email), v_vars,
        'NOTICE_BROADCAST', n.tenant_id, n.property_id,
        'notice:' || n.id::text || ':email:' || rec.email);
      v_email := v_email + 1;
    END IF;
  END LOOP;

  -- Wardens / accountants / hostel admins of this property: active, unrevoked assignments scoped to
  -- it, or tenant-wide ones (property_id null). Staff of other properties are not told.
  IF n.audience_type IN ('ALL', 'WARDENS', 'ACCOUNTANTS') THEN
    v_roles := CASE n.audience_type
      WHEN 'WARDENS' THEN ARRAY['WARDEN']
      WHEN 'ACCOUNTANTS' THEN ARRAY['ACCOUNTANT']
      ELSE ARRAY['WARDEN', 'ACCOUNTANT', 'HOSTEL_ADMIN']
    END;
    FOR rec IN
      SELECT p.id AS profile_id, p.phone, p.email,
             CASE
               WHEN bool_or(ra.role::text = 'HOSTEL_ADMIN') THEN 'ADMIN'
               WHEN bool_or(ra.role::text = 'WARDEN') THEN 'WARDEN'
               ELSE 'ACCOUNTANT'
             END AS audience
        FROM public.role_assignments ra
        JOIN public.profiles p ON p.id = ra.user_id
       WHERE ra.tenant_id = n.tenant_id
         AND ra.role::text = ANY(v_roles)
         AND ra.revoked_at IS NULL
         AND ra.is_active = true
         AND (ra.property_id IS NULL OR ra.property_id = n.property_id)
       GROUP BY p.id, p.phone, p.email
    LOOP
      IF public.fn_enqueue_in_app_notification(
           n.tenant_id, n.property_id, rec.profile_id,
           'NOTICE_BROADCAST', 'notice_broadcast',
           v_base || jsonb_build_object('audience', rec.audience),
           'notice:' || n.id::text || ':' || rec.profile_id::text
         ) IS NOT NULL THEN
        v_in_app := v_in_app + 1;
      END IF;
      IF 'SMS' = ANY(n.channels) AND rec.phone IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification('SMS', 'notice_broadcast',
          jsonb_build_object('phone', rec.phone), v_vars,
          'NOTICE_BROADCAST', n.tenant_id, n.property_id,
          'notice:' || n.id::text || ':sms:' || rec.phone);
        v_sms := v_sms + 1;
      END IF;
      IF 'WHATSAPP' = ANY(n.channels) AND rec.phone IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification('WHATSAPP', 'notice_broadcast',
          jsonb_build_object('phone', rec.phone), v_vars,
          'NOTICE_BROADCAST', n.tenant_id, n.property_id,
          'notice:' || n.id::text || ':wa:' || rec.phone);
        v_wa := v_wa + 1;
      END IF;
      IF 'EMAIL' = ANY(n.channels) AND rec.email IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification('EMAIL', 'notice_broadcast',
          jsonb_build_object('email', rec.email), v_vars,
          'NOTICE_BROADCAST', n.tenant_id, n.property_id,
          'notice:' || n.id::text || ':email:' || rec.email);
        v_email := v_email + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('in_app', v_in_app, 'sms', v_sms, 'whatsapp', v_wa, 'email', v_email);
END $$;

REVOKE ALL ON FUNCTION public.fn_fanout_notice(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fanout_notice(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. fn_publish_scheduled_notices (cron): same behaviour, delivery via fn_fanout_notice
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_publish_scheduled_notices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n       record;
  v_count integer := 0;
BEGIN
  FOR n IN
    SELECT id, expires_at
      FROM public.notices
     WHERE status = 'SCHEDULED'
       AND deleted_at IS NULL
       AND publish_at IS NOT NULL
       AND publish_at <= now()
     LIMIT 200
     FOR UPDATE SKIP LOCKED
  LOOP
    -- Expiry before publication: a notice that has already expired is never published or delivered.
    -- It goes straight to EXPIRED (kept in history). Same <= rule as fn_expire_notices().
    IF n.expires_at IS NOT NULL AND n.expires_at <= now() THEN
      UPDATE public.notices SET status = 'EXPIRED' WHERE id = n.id AND status = 'SCHEDULED';
      CONTINUE;
    END IF;

    UPDATE public.notices
       SET status = 'PUBLISHED', published_at = now()
     WHERE id = n.id AND status = 'SCHEDULED';
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    PERFORM public.fn_fanout_notice(n.id);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.fn_publish_scheduled_notices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_publish_scheduled_notices() TO service_role;

-- -----------------------------------------------------------------------------
-- 4. fn_publish_notice_now (publish-notice Edge Function, service role)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_publish_notice_now(p_notice_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status     text;
  v_deleted_at timestamptz;
  v_publish_at timestamptz;
  v_expires_at timestamptz;
  v_counts     jsonb;
BEGIN
  IF p_notice_id IS NULL THEN
    RAISE EXCEPTION 'Notice id is required' USING ERRCODE = '22023', HINT = 'NOTICE_ID_REQUIRED';
  END IF;

  SELECT status, deleted_at, publish_at, expires_at
    INTO v_status, v_deleted_at, v_publish_at, v_expires_at
    FROM public.notices
   WHERE id = p_notice_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('published', false, 'status', NULL);
  END IF;

  IF v_status <> 'SCHEDULED' OR v_deleted_at IS NOT NULL
     OR v_publish_at IS NULL OR v_publish_at > now() THEN
    RETURN jsonb_build_object('published', false, 'status', v_status);
  END IF;

  IF v_expires_at IS NOT NULL AND v_expires_at <= now() THEN
    UPDATE public.notices SET status = 'EXPIRED' WHERE id = p_notice_id AND status = 'SCHEDULED';
    RETURN jsonb_build_object('published', false, 'status', 'EXPIRED');
  END IF;

  UPDATE public.notices
     SET status = 'PUBLISHED', published_at = now()
   WHERE id = p_notice_id AND status = 'SCHEDULED';

  v_counts := public.fn_fanout_notice(p_notice_id);
  RETURN jsonb_build_object('published', true, 'status', 'PUBLISHED') || v_counts;
END $$;

REVOKE ALL ON FUNCTION public.fn_publish_notice_now(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_publish_notice_now(uuid) TO service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B7') ON CONFLICT DO NOTHING;
