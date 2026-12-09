-- =============================================================================
-- QA SEC-1 (Phase 7, 2026-12-08): confirm_admission links a student record only to a VERIFIED login.
--
-- Why: B5 `confirm_admission` (post-login-link Edge Function) and web confirmStudentAdmission picked the
-- account to link by matching students.email / students.phone against public.profiles.email /
-- profiles.phone. Every signed-in user can write those two columns on their own profile
-- (phase1_profiles_self_all, FOR ALL USING/CHECK auth.uid() = id) without verifying them, and
-- profiles.email has no uniqueness. Someone who signed up before the real student could put the
-- student's email (or phone, if no other profile holds it yet) on their own profile; a warden tapping
-- "Confirm & link account" then handed that login students.profile_id, portal access, an ACTIVE
-- membership and a STUDENT role.
--
-- Fix: the match is made on auth.users only, on identifiers Supabase Auth itself verified:
--   * email  = lower(trim(student.email)) AND email_confirmed_at IS NOT NULL   (email confirmations are
--     on: supabase/config.toml [auth.email] enable_confirmations = true), or
--   * normalize_phone(phone) = normalize_phone(student.phone) AND phone_confirmed_at IS NOT NULL
--     (the same rule fn_post_login_link uses for the `self` action);
-- deleted, banned and anonymous users never match, and the user must have a public.profiles row.
-- The email and phone matches are unioned; more than one distinct user is reported as 'ambiguous' and
-- nothing is linked (the caller returns 409 ACCOUNT_AMBIGUOUS) instead of picking one with limit(1).
-- auth.users.email / phone are unique in GoTrue, so 'ambiguous' means the email belongs to one verified
-- login and the phone to another.
--
-- Returns jsonb: {status:'none'} | {status:'ok', profile_id} | {status:'ambiguous', count}.
-- service_role only: it reads auth.users and reveals which login holds a contact detail.
--
-- Callers (keep in step): supabase/functions/post-login-link (confirm_admission) and web
-- src/lib/student.functions.ts confirmStudentAdmission.
-- Apply order: any time after 20261208090600 (independent of the other v2 files). Re-runnable.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_match_verified_account(p_email text, p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email text := lower(nullif(trim(coalesce(p_email, '')), ''));
  v_phone text := public.normalize_phone(p_phone);
  v_ids uuid[];
BEGIN
  -- A partial number (fewer than 10 digits) is not an identity.
  IF v_phone IS NOT NULL AND length(v_phone) <> 10 THEN
    v_phone := NULL;
  END IF;
  IF v_email IS NULL AND v_phone IS NULL THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  SELECT coalesce(array_agg(DISTINCT u.id), ARRAY[]::uuid[]) INTO v_ids
    FROM auth.users u
    JOIN public.profiles p ON p.id = u.id
   WHERE u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until < now())
     AND coalesce(u.is_anonymous, false) = false
     AND (
       (v_email IS NOT NULL AND u.email_confirmed_at IS NOT NULL AND lower(u.email) = v_email)
       OR
       (v_phone IS NOT NULL AND u.phone_confirmed_at IS NOT NULL AND public.normalize_phone(u.phone) = v_phone)
     );

  IF cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('status', 'none');
  ELSIF cardinality(v_ids) = 1 THEN
    RETURN jsonb_build_object('status', 'ok', 'profile_id', v_ids[1]);
  END IF;
  RETURN jsonb_build_object('status', 'ambiguous', 'count', cardinality(v_ids));
END;
$$;

COMMENT ON FUNCTION public.fn_match_verified_account(text, text) IS
  'QA SEC-1: the login to link a student record to, matched only on Auth-verified email / phone '
  '(auth.users email_confirmed_at / phone_confirmed_at). Returns {status: none|ok|ambiguous}. '
  'service_role only (post-login-link confirm_admission, web confirmStudentAdmission).';

REVOKE ALL ON FUNCTION public.fn_match_verified_account(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_match_verified_account(text, text) TO service_role;
