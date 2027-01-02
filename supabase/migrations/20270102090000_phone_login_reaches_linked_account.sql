-- A phone (or email) login reaches the account that holds the person's role.
--
-- Problem: a student added with an email gets an email-only login (provisionStudentPortalAccount); the
-- mobile number stays on the students row. Signing in with that number then created a second, empty login,
-- and fn_post_login_link rightly refused to take the record from the first one, so the person was told
-- "not linked to any hostel". Staff who saved a number on their profile were refused outright
-- ('profile_only').
--
-- Fix:
--   1. fn_prepare_phone_login(phone), called by both OTP senders before the code is sent: when exactly one
--      existing login owns this number's record, the number is put on that login, UNCONFIRMED. GoTrue then
--      sends the code to that login and confirms the number only when the right code is entered, so an OTP
--      still proves possession and nothing is trusted from the caller.
--   2. fn_post_login_link also links by VERIFIED email when the phone rules linked nothing.
--
-- Not changed: nobody is moved between two logins that both hold a role; a parent record that belongs to
-- another login still goes to staff review (D-TAKEOVER).

-- ---------------------------------------------------------------------------------------------------
-- Does this login hold anything (role, membership role, student or guardian record, open review)?
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.login_is_in_use(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.role_assignments r WHERE r.user_id = p_user_id AND r.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.platform_role_assignments p WHERE p.user_id = p_user_id AND p.revoked_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.students s WHERE s.profile_id = p_user_id AND s.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.profile_id = p_user_id AND g.deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.guardian_link_reviews v WHERE v.claimant_user_id = p_user_id AND v.status = 'OPEN')
$$;
REVOKE ALL ON FUNCTION private.login_is_in_use(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- fn_prepare_phone_login
-- Returns {status}: 'ready' (a login in use already has the number), 'attached' (put on the one login that
-- owns the record), 'ambiguous' (more than one), 'blocked' (someone else's number is in the way) or 'none'.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_prepare_phone_login(p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm    text := public.normalize_phone(p_phone);
  v_e164    text;
  v_ids     uuid[];
  v_target  uuid;
  v_tenant  uuid;
  v_shells  uuid[];
  v_now     timestamptz := now();
BEGIN
  IF v_norm IS NULL OR v_norm !~ '^[6-9][0-9]{9}$' THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;
  v_e164 := '91' || v_norm;
  PERFORM pg_advisory_xact_lock(hashtextextended('profile-phone:' || v_norm, 0));

  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.phone = v_e164 AND private.login_is_in_use(u.id)) THEN
    RETURN jsonb_build_object('status', 'ready');
  END IF;

  WITH candidate AS (
    -- a. A login in use that already holds this number, stored in an old format.
    SELECT u.id
      FROM auth.users u
     WHERE public.normalize_phone(u.phone) = v_norm
       AND private.login_is_in_use(u.id)
    UNION
    -- b. The login of a student record with this number. Staff typed the number, so it may only open a
    --    login that holds nothing but student access in that same tenant. A number that is also on a
    --    parent's record, or on another student's, is not this student's alone.
    SELECT s.profile_id
      FROM public.students s
     WHERE s.profile_id IS NOT NULL
       AND s.deleted_at IS NULL
       AND public.normalize_phone(s.phone) = v_norm
       AND NOT EXISTS (SELECT 1 FROM public.guardians g
                        WHERE g.deleted_at IS NULL AND public.normalize_phone(g.phone) = v_norm
                          AND g.profile_id IS DISTINCT FROM s.profile_id)
       AND NOT EXISTS (SELECT 1 FROM public.students o
                        WHERE o.deleted_at IS NULL AND public.normalize_phone(o.phone) = v_norm
                          AND o.profile_id IS DISTINCT FROM s.profile_id)
       AND NOT EXISTS (SELECT 1 FROM public.role_assignments r
                        WHERE r.user_id = s.profile_id AND r.revoked_at IS NULL
                          AND (r.tenant_id <> s.tenant_id OR r.role <> 'STUDENT'))
       AND NOT EXISTS (SELECT 1 FROM public.guardians g
                        WHERE g.profile_id = s.profile_id AND g.deleted_at IS NULL)
    UNION
    -- c. The login of a parent record with this number, same limits.
    SELECT g.profile_id
      FROM public.guardians g
     WHERE g.profile_id IS NOT NULL
       AND g.deleted_at IS NULL
       AND public.normalize_phone(g.phone) = v_norm
       AND NOT EXISTS (SELECT 1 FROM public.guardians o
                        WHERE o.deleted_at IS NULL
                          AND ((o.profile_id = g.profile_id AND o.tenant_id <> g.tenant_id)
                            OR (public.normalize_phone(o.phone) = v_norm AND o.profile_id <> g.profile_id)))
       AND NOT EXISTS (SELECT 1 FROM public.role_assignments r
                        WHERE r.user_id = g.profile_id AND r.revoked_at IS NULL AND r.role <> 'PARENT')
       AND NOT EXISTS (SELECT 1 FROM public.students s
                        WHERE s.profile_id = g.profile_id AND s.deleted_at IS NULL)
    UNION
    -- d. The login whose owner saved this number on their own profile (staff, hostel admins). Anyone can
    --    type any number there, so never when it is on a student or parent record of somebody else: once
    --    confirmed, the phone link would hand them that record.
    SELECT p.id
      FROM public.profiles p
     WHERE public.normalize_phone(p.phone) = v_norm
       AND private.login_is_in_use(p.id)
       AND NOT EXISTS (SELECT 1 FROM public.guardians g
                        WHERE g.deleted_at IS NULL AND public.normalize_phone(g.phone) = v_norm
                          AND g.profile_id IS DISTINCT FROM p.id)
       AND NOT EXISTS (SELECT 1 FROM public.students o
                        WHERE o.deleted_at IS NULL AND public.normalize_phone(o.phone) = v_norm
                          AND o.profile_id IS DISTINCT FROM p.id)
  )
  SELECT array_agg(DISTINCT id) INTO v_ids FROM candidate;

  IF v_ids IS NULL THEN
    RETURN jsonb_build_object('status', 'none');
  ELSIF cardinality(v_ids) > 1 THEN
    RETURN jsonb_build_object('status', 'ambiguous');
  END IF;
  v_target := v_ids[1];

  -- Never a platform admin, a disabled login, or one that signs in with a different number.
  IF NOT EXISTS (
       SELECT 1 FROM auth.users u
        WHERE u.id = v_target
          AND u.deleted_at IS NULL
          AND (u.banned_until IS NULL OR u.banned_until < v_now)
          AND NOT coalesce(u.is_anonymous, false)
          AND NOT coalesce(u.is_sso_user, false)
          AND (nullif(u.phone, '') IS NULL OR public.normalize_phone(u.phone) = v_norm))
     OR EXISTS (SELECT 1 FROM public.platform_role_assignments p
                 WHERE p.user_id = v_target AND p.revoked_at IS NULL) THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  -- Empty logins holding the number: made by an earlier OTP sign-in, or never confirmed. Only these give it
  -- up; a login with an email that confirmed this number keeps it.
  SELECT array_agg(u.id) INTO v_shells
    FROM auth.users u
   WHERE u.id <> v_target AND public.normalize_phone(u.phone) = v_norm;
  IF EXISTS (SELECT 1 FROM auth.users u
              WHERE u.id = ANY (v_shells)
                AND (private.login_is_in_use(u.id)
                     OR (nullif(u.email, '') IS NOT NULL AND u.phone_confirmed_at IS NOT NULL))) THEN
    RETURN jsonb_build_object('status', 'blocked');
  END IF;

  IF v_shells IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE user_id = ANY (v_shells);
    DELETE FROM auth.identities WHERE user_id = ANY (v_shells) AND provider = 'phone';
    UPDATE auth.users
       SET phone = NULL, phone_confirmed_at = NULL, updated_at = v_now
     WHERE id = ANY (v_shells);
    UPDATE public.profiles SET phone = NULL
     WHERE id = ANY (v_shells) AND public.normalize_phone(phone) = v_norm;
  END IF;

  -- The identity row matters: without it GoTrue would create one on the first code and, for a login whose
  -- email is not confirmed yet, drop that email.
  UPDATE auth.users
     SET phone = v_e164,
         phone_confirmed_at = CASE WHEN phone = v_e164 THEN phone_confirmed_at END,
         raw_app_meta_data = jsonb_set(
           coalesce(raw_app_meta_data, '{}'::jsonb), '{providers}',
           CASE WHEN coalesce(raw_app_meta_data->'providers', '[]'::jsonb) ? 'phone'
                THEN raw_app_meta_data->'providers'
                ELSE coalesce(raw_app_meta_data->'providers', '[]'::jsonb) || '["phone"]'::jsonb END),
         updated_at = v_now
   WHERE id = v_target;
  INSERT INTO auth.identities (provider_id, user_id, provider, identity_data, created_at, updated_at)
  VALUES (v_target::text, v_target, 'phone',
          jsonb_build_object('sub', v_target::text, 'phone', v_e164, 'email_verified', false, 'phone_verified', false),
          v_now, v_now)
  ON CONFLICT (provider_id, provider) DO UPDATE
    SET identity_data = auth.identities.identity_data || jsonb_build_object('phone', v_e164), updated_at = v_now;

  UPDATE public.profiles p SET phone = '+' || v_e164
   WHERE p.id = v_target AND nullif(p.phone, '') IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles o
                      WHERE o.id <> p.id AND public.normalize_phone(o.phone) = v_norm);

  SELECT coalesce(
           (SELECT r.tenant_id FROM public.role_assignments r
             WHERE r.user_id = v_target AND r.revoked_at IS NULL ORDER BY r.granted_at DESC LIMIT 1),
           (SELECT s.tenant_id FROM public.students s WHERE s.profile_id = v_target AND s.deleted_at IS NULL LIMIT 1),
           (SELECT g.tenant_id FROM public.guardians g WHERE g.profile_id = v_target AND g.deleted_at IS NULL LIMIT 1))
    INTO v_tenant;
  INSERT INTO public.audit_logs (tenant_id, action, entity_type, entity_id, after_data)
  VALUES (v_tenant, 'PHONE_LOGIN_ATTACHED', 'profiles', v_target,
          jsonb_build_object('released_logins', coalesce(to_jsonb(v_shells), '[]'::jsonb)));

  RETURN jsonb_build_object('status', 'attached');
END $$;

REVOKE ALL ON FUNCTION public.fn_prepare_phone_login(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_prepare_phone_login(text) TO service_role;
COMMENT ON FUNCTION public.fn_prepare_phone_login(text) IS
  'Before an OTP is sent: puts the number, unconfirmed, on the single login that owns its record. service_role only.';

-- ---------------------------------------------------------------------------------------------------
-- Verified-email link, for a login that holds nothing yet. Same grants as the phone link.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.link_login_by_email(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email     text;
  v_match     public.students%ROWTYPE;
  v_count     integer;
  v_guardians integer := 0;
  v_row       record;
  v_now       timestamptz := now();
BEGIN
  SELECT lower(nullif(btrim(u.email), '')) INTO v_email
    FROM auth.users u
   WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL;
  IF v_email IS NULL OR private.login_is_in_use(p_user_id) THEN
    RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', 0);
  END IF;

  -- Every live student with this email counts, linked or not: more than one means staff must decide.
  SELECT count(*) INTO v_count FROM public.students s
   WHERE s.deleted_at IS NULL AND lower(btrim(s.email::text)) = v_email;
  IF v_count > 0 THEN
    IF v_count > 1 THEN
      RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', 0, 'reason', 'ambiguous');
    END IF;
    SELECT s.* INTO v_match FROM public.students s
     WHERE s.deleted_at IS NULL AND lower(btrim(s.email::text)) = v_email
     FOR UPDATE;
    IF v_match.profile_id IS NOT NULL THEN
      RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', 0, 'reason', 'record_already_linked');
    END IF;
    -- Public-form applicants are only linked by fn_link_public_applicant.
    IF v_match.status = 'APPLICANT' AND coalesce(v_match.metadata->>'origin', '') = 'apply_form' THEN
      RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', 0, 'reason', 'no_match');
    END IF;
    IF EXISTS (SELECT 1 FROM public.tenant_memberships m
                WHERE m.user_id = p_user_id AND m.tenant_id = v_match.tenant_id
                  AND m.status IN ('SUSPENDED', 'REVOKED')) THEN
      RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', 0, 'reason', 'membership_blocked');
    END IF;

    UPDATE public.students SET profile_id = p_user_id, portal_access_enabled = true WHERE id = v_match.id;
    INSERT INTO public.tenant_memberships (tenant_id, user_id, status, joined_at)
    VALUES (v_match.tenant_id, p_user_id, 'ACTIVE', v_now)
    ON CONFLICT (tenant_id, user_id) DO UPDATE
      SET status = 'ACTIVE', joined_at = coalesce(public.tenant_memberships.joined_at, v_now)
      WHERE public.tenant_memberships.status = 'INVITED';
    INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, is_active, granted_at)
    VALUES (v_match.tenant_id, p_user_id, 'STUDENT', v_match.property_id, true, v_now);
    INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_match.tenant_id, v_match.property_id, p_user_id, 'STUDENT_AUTO_LINKED', 'students', v_match.id,
            jsonb_build_object('matched_on', 'email', 'admission_number', v_match.admission_number,
                               'status', v_match.status));
    RETURN jsonb_build_object('students_linked', 1, 'guardians_linked', 0);
  END IF;

  FOR v_row IN
    UPDATE public.guardians g
       SET profile_id = p_user_id, portal_access_enabled = true
     WHERE g.profile_id IS NULL AND g.deleted_at IS NULL AND lower(btrim(g.email::text)) = v_email
    RETURNING g.id, g.tenant_id
  LOOP
    v_guardians := v_guardians + 1;
    INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_row.tenant_id, p_user_id, 'GUARDIAN_AUTO_LINKED', 'guardians', v_row.id,
            jsonb_build_object('matched_on', 'email', 'profile_id', p_user_id));
  END LOOP;
  RETURN jsonb_build_object('students_linked', 0, 'guardians_linked', v_guardians);
END $$;
REVOKE ALL ON FUNCTION private.link_login_by_email(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- fn_post_login_link = the unchanged phone rules (20261208092100), then the email link.
-- The result keeps its shape, so the web server and the post-login-link Edge Function need no change.
-- ---------------------------------------------------------------------------------------------------
ALTER FUNCTION public.fn_post_login_link(uuid) RENAME TO fn_post_login_link_by_phone;
ALTER FUNCTION public.fn_post_login_link_by_phone(uuid) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.fn_post_login_link_by_phone(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.fn_post_login_link(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb := private.fn_post_login_link_by_phone(p_user_id);
  v_email  jsonb;
BEGIN
  -- Must never break sign-in: swallow and report.
  BEGIN
    v_email := private.link_login_by_email(p_user_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_post_login_link: email link failed for %: %', p_user_id, SQLERRM;
    RETURN v_result;
  END;
  IF (v_email->>'students_linked')::int > 0 OR (v_email->>'guardians_linked')::int > 0 THEN
    v_result := v_result || jsonb_build_object(
      'students_linked', (v_email->>'students_linked')::int,
      'guardians_linked', (v_email->>'guardians_linked')::int,
      'student_link_reason', CASE WHEN (v_email->>'students_linked')::int > 0 THEN NULL ELSE 'guardian_account' END);
  END IF;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.fn_post_login_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_login_link(uuid) TO service_role;
COMMENT ON FUNCTION public.fn_post_login_link(uuid) IS
  'Links a login to its records by verified phone, else by verified email. service_role only.';
