-- =============================================================================
-- B5 (Mobile v2 backend contract): post-login linking. (S4 lives in 20261208090050.)
--
-- 1. fn_guardians_guard_self_update: skip the self-service guard when there is no end user
--    (auth.uid() IS NULL: service role / internal SECURITY DEFINER work), exactly like
--    fn_students_guard_self_update already does via fn_is_acting_as_student_only. Before this, the
--    guard raised 'Guardians may only update their own name, …' for the service-role phone link in
--    web resolvePostLoginDestination / linkGuardianProfileOnLogin (profile_id and
--    portal_access_enabled changes with no staff auth.uid()), so a matching guardian could never be
--    linked on login. End users are unaffected: they always have an auth.uid(), and anon has no
--    UPDATE policy on guardians.
--
-- 2. fn_post_login_link(p_user_id) -> jsonb. service_role only; called by the post-login-link Edge
--    Function with the uid taken from the caller's verified JWT (never from the request body).
--    Ports the linking half of web resolvePostLoginDestination (src/lib/post-login.functions.ts):
--      a. fn_link_public_applicant(p_user_id) (unchanged; failures are swallowed, as on web);
--      b. guardian link by VERIFIED phone (auth.users.phone_confirmed_at IS NOT NULL — stricter than
--         web), matched with normalize_phone (same rule as web phoneNumbersMatch), in SQL;
--      c. student link by verified phone, only when the user has no guardian link after (b).
--         Stricter than web: links only when exactly ONE unlinked live student matches (web links the
--         first and then fails on uniq_students_profile for the second), never when the user already
--         has a live student, and never into a tenant where the user's membership is SUSPENDED or
--         REVOKED (web upserts it back to ACTIVE). Public-form applicants are excluded (they are linked
--         only by fn_link_public_applicant).
--    Never provisions a tenant and never activates invites.
--
-- 3. The S4 fix (fn_activate_my_invites + dropping the "self activate" UPDATE policies) moved to
--    20261208090050_s4_activate_invites_lockdown.sql so it deploys before every SECURITY DEFINER
--    function in this batch that trusts is_hostel_admin / warden_can_write_scope. The file name is
--    kept for history; the 'S4' capability row is written there.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Guardian self-update guard: no end user -> no self-service restriction
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guardians_guard_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  -- No end user (service role, or internal SECURITY DEFINER work such as fn_post_login_link):
  -- not the self-service path. RLS still decides who can reach this table at all.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Staff (Super Admin / Hostel Admin / Warden of this tenant) may change
  -- anything via guardians_write_staff — only restrict the self-service path.
  IF public.is_super_admin(auth.uid())
     OR public.has_tenant_role(auth.uid(), OLD.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
     OR public.has_tenant_role(auth.uid(), OLD.tenant_id, 'WARDEN'::public.app_role) THEN
    RETURN NEW;
  END IF;

  IF NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.profile_id IS DISTINCT FROM OLD.profile_id
     OR NEW.portal_access_enabled IS DISTINCT FROM OLD.portal_access_enabled
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Guardians may only update their own name, email, occupation and address';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_guardians_guard_self_update() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. fn_post_login_link
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_post_login_link(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_applicant        jsonb;
  v_phone            text;
  v_guardians_linked integer := 0;
  v_students_linked  integer := 0;
  v_student_reason   text := NULL;
  v_candidates       integer;
  v_match            public.students%ROWTYPE;
  v_membership       text;
  v_now              timestamptz := now();
  v_row              record;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'A user id is required' USING ERRCODE = '22023', HINT = 'USER_ID_REQUIRED';
  END IF;

  -- One post-login link per user at a time (a second concurrent login waits, then sees the links).
  PERFORM pg_advisory_xact_lock(hashtextextended('post-login-link-user:' || p_user_id, 0));

  -- a. Public-form applicant. Must never break sign-in: swallow and report.
  BEGIN
    v_applicant := public.fn_link_public_applicant(p_user_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_post_login_link: fn_link_public_applicant failed for %: %', p_user_id, SQLERRM;
    v_applicant := jsonb_build_object('linked', false, 'reason', 'error');
  END;

  -- Verified phone only, read from auth.users (never from caller input).
  SELECT CASE WHEN u.phone_confirmed_at IS NOT NULL THEN public.normalize_phone(u.phone) END
    INTO v_phone
    FROM auth.users u
   WHERE u.id = p_user_id;

  IF v_phone IS NULL THEN
    RETURN jsonb_build_object(
      'applicant', coalesce(v_applicant, jsonb_build_object('linked', false, 'reason', 'no_user')),
      'guardians_linked', 0,
      'students_linked', 0,
      'student_link_reason', 'no_verified_phone');
  END IF;

  -- b. Guardian link (every tenant), web linkGuardianProfiles parity.
  FOR v_row IN
    UPDATE public.guardians g
       SET profile_id = p_user_id, portal_access_enabled = true
     WHERE g.profile_id IS NULL
       AND g.deleted_at IS NULL
       AND public.normalize_phone(g.phone) = v_phone
    RETURNING g.id, g.tenant_id
  LOOP
    v_guardians_linked := v_guardians_linked + 1;
    INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_row.tenant_id, p_user_id, 'GUARDIAN_AUTO_LINKED', 'guardians', v_row.id,
            jsonb_build_object('matched_on', 'phone', 'profile_id', p_user_id));
  END LOOP;

  -- c. Student link, only for a user who is not a guardian (a number that belongs to a guardian is
  --    that guardian's login, not the login of a student row that lists the same number).
  IF EXISTS (SELECT 1 FROM public.guardians WHERE profile_id = p_user_id AND deleted_at IS NULL) THEN
    v_student_reason := 'guardian_account';
  ELSIF EXISTS (SELECT 1 FROM public.students WHERE profile_id = p_user_id AND deleted_at IS NULL) THEN
    v_student_reason := 'already_linked';
  ELSE
    SELECT count(*) INTO v_candidates
      FROM public.students s
     WHERE s.profile_id IS NULL
       AND s.deleted_at IS NULL
       AND public.normalize_phone(s.phone) = v_phone
       AND NOT (s.status = 'APPLICANT' AND coalesce(s.metadata->>'origin', '') = 'apply_form');

    IF v_candidates = 0 THEN
      v_student_reason := 'no_match';
    ELSIF v_candidates > 1 THEN
      v_student_reason := 'ambiguous';
    ELSE
      SELECT s.* INTO v_match
        FROM public.students s
       WHERE s.profile_id IS NULL
         AND s.deleted_at IS NULL
         AND public.normalize_phone(s.phone) = v_phone
         AND NOT (s.status = 'APPLICANT' AND coalesce(s.metadata->>'origin', '') = 'apply_form')
       FOR UPDATE;

      SELECT m.status INTO v_membership
        FROM public.tenant_memberships m
       WHERE m.user_id = p_user_id AND m.tenant_id = v_match.tenant_id;

      IF v_membership IN ('SUSPENDED', 'REVOKED') THEN
        v_student_reason := 'membership_blocked';
      ELSE
        BEGIN
          UPDATE public.students
             SET profile_id = p_user_id, portal_access_enabled = true
           WHERE id = v_match.id AND profile_id IS NULL;
          IF FOUND THEN
            v_students_linked := 1;
          ELSE
            v_student_reason := 'record_already_linked';
          END IF;
        EXCEPTION WHEN unique_violation THEN
          -- uniq_students_profile: linked elsewhere concurrently.
          v_student_reason := 'already_linked';
        END;

        IF v_students_linked = 1 THEN
          INSERT INTO public.tenant_memberships (tenant_id, user_id, status, joined_at)
          VALUES (v_match.tenant_id, p_user_id, 'ACTIVE', v_now)
          ON CONFLICT (tenant_id, user_id) DO UPDATE
            SET status = 'ACTIVE', joined_at = coalesce(public.tenant_memberships.joined_at, v_now)
            WHERE public.tenant_memberships.status = 'INVITED';

          IF NOT EXISTS (SELECT 1 FROM public.role_assignments r
                          WHERE r.user_id = p_user_id AND r.tenant_id = v_match.tenant_id
                            AND r.role = 'STUDENT' AND r.revoked_at IS NULL) THEN
            INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, is_active, granted_at)
            VALUES (v_match.tenant_id, p_user_id, 'STUDENT', v_match.property_id, true, v_now);
          END IF;

          INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data)
          VALUES (v_match.tenant_id, v_match.property_id, p_user_id, 'STUDENT_AUTO_LINKED', 'students', v_match.id,
                  jsonb_build_object('matched_on', 'phone', 'admission_number', v_match.admission_number,
                                     'status', v_match.status));
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'applicant', coalesce(v_applicant, jsonb_build_object('linked', false, 'reason', 'no_user')),
    'guardians_linked', v_guardians_linked,
    'students_linked', v_students_linked,
    'student_link_reason', v_student_reason);
END $$;

REVOKE ALL ON FUNCTION public.fn_post_login_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_login_link(uuid) TO service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B5') ON CONFLICT DO NOTHING;
