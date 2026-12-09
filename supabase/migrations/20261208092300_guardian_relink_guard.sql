-- =============================================================================
-- D-TAKEOVER hardening (review fix, 2026-12-08): a guardian record's login (guardians.profile_id) is never
-- moved by a plain table write from a user session.
--
-- Why: guardians_write_staff (FOR ALL, any HOSTEL_ADMIN / WARDEN of the tenant) plus the table grants let
-- any warden or admin `PATCH /rest/v1/guardians?id=eq.<g> {profile_id: <any uid>}`, and
-- fn_guardians_guard_self_update returned early for staff, so a parent portal (every parent read policy
-- follows guardians.profile_id) could be handed to another login silently: no review, no audit. That is
-- exactly what D-TAKEOVER forbids. Column-level REVOKE does not help here (Supabase grants UPDATE on the
-- whole table, and a column REVOKE does not remove a table-level grant), so the rule lives in triggers.
--
-- After this migration guardians.profile_id changes only through:
--   1. no end user (auth.uid() IS NULL): the service role and internal SECURITY DEFINER work without a
--      user, i.e. the verified-phone link (fn_post_login_link via the post-login-link Edge Function, web
--      resolvePostLoginDestination / linkGuardianProfileOnLogin), which only ever fills a NULL profile_id;
--   2. RELINK in fn_resolve_guardian_link_review (20261208092100): accepted while that RPC's
--      transaction-local flag `hostylia.guardian_relink_review` holds the id of an OPEN review of THIS
--      guardian whose claimant is the new profile_id, and the caller answers for the guardian (Super Admin,
--      or fn_admin_answers_for_guardian). Clients cannot call set_config (pg_catalog is not exposed), and
--      even a forged flag needs a matching OPEN review. Audited by the RPC (GUARDIAN_RELINKED_AFTER_REVIEW);
--   3. UNLINK: a Super Admin or a Hostel Admin who answers for the guardian sets profile_id to NULL (the
--      login loses the children at once; a later verified-phone sign-in links again). Audited here as
--      GUARDIAN_LOGIN_UNLINKED.
-- Anything else from a user session raises 42501 HINT GUARDIAN_RELINK_REVIEW_REQUIRED: wardens and admins
-- PATCHing profile_id, a parent changing their own, a staff INSERT of a guardian row that already carries
-- a login (which would bypass the rule through a new row + a student_guardians link).
--
-- Nothing in the web or mobile apps writes guardians.profile_id from a user session (checked 2026-12-08:
-- web links use the service role; fn_update_student_guardian_details never sets it; mobile only self-edits
-- name / email / occupation / address), so no client changes.
--
-- Apply order: after 20261208092100 (fn_admin_answers_for_guardian, guardian_link_reviews).
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. UPDATE guard (replaces the 20261208090600 definition; trigger trg_guardians_guard_self_update is
--    unchanged and keeps calling it BEFORE UPDATE)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guardians_guard_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_review text;
  v_answers boolean;
BEGIN
  -- No end user (service role, or internal SECURITY DEFINER work such as fn_post_login_link):
  -- not a user write. RLS still decides who can reach this table at all.
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- The login of a guardian record (D-TAKEOVER): reviewed RELINK or audited UNLINK only.
  IF NEW.profile_id IS DISTINCT FROM OLD.profile_id THEN
    v_answers := public.is_super_admin(v_uid)
                 OR public.fn_admin_answers_for_guardian(v_uid, OLD.tenant_id, OLD.id);
    v_review := nullif(current_setting('hostylia.guardian_relink_review', true), '');

    IF v_answers AND v_review IS NOT NULL AND NEW.profile_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.guardian_link_reviews r
          WHERE r.id::text = v_review
            AND r.guardian_id = OLD.id
            AND r.status = 'OPEN'
            AND r.claimant_user_id = NEW.profile_id) THEN
      NULL;  -- RELINK inside fn_resolve_guardian_link_review (audited there).
    ELSIF v_answers AND NEW.profile_id IS NULL THEN
      INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, before_data, after_data)
      VALUES (OLD.tenant_id, v_uid, 'GUARDIAN_LOGIN_UNLINKED', 'guardians', OLD.id,
              jsonb_build_object('profile_id', OLD.profile_id, 'portal_access_enabled', OLD.portal_access_enabled),
              jsonb_build_object('profile_id', NULL, 'portal_access_enabled', NEW.portal_access_enabled));
    ELSE
      RAISE EXCEPTION 'A parent''s sign-in can only be changed through a reviewed request'
        USING ERRCODE = '42501', HINT = 'GUARDIAN_RELINK_REVIEW_REQUIRED';
    END IF;
  END IF;

  -- Staff (Super Admin / Hostel Admin / Warden of this tenant) may change the other columns via
  -- guardians_write_staff: only the self-service path is restricted below.
  IF public.is_super_admin(v_uid)
     OR public.has_tenant_role(v_uid, OLD.tenant_id, 'HOSTEL_ADMIN'::public.app_role)
     OR public.has_tenant_role(v_uid, OLD.tenant_id, 'WARDEN'::public.app_role) THEN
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
-- 2. INSERT guard: a user session never creates a guardian row that already has a login
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guardians_guard_insert_login()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'A parent''s sign-in is linked by a verified phone login or a reviewed request, not on create'
      USING ERRCODE = '42501', HINT = 'GUARDIAN_RELINK_REVIEW_REQUIRED';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_guardians_guard_insert_login() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guardians_guard_insert_login ON public.guardians;
CREATE TRIGGER trg_guardians_guard_insert_login
  BEFORE INSERT ON public.guardians
  FOR EACH ROW
  WHEN (NEW.profile_id IS NOT NULL)
  EXECUTE FUNCTION public.fn_guardians_guard_insert_login();

COMMENT ON TRIGGER trg_guardians_guard_self_update ON public.guardians IS
  'Column guard for guardians. D-TAKEOVER (20261208092300): from a user session profile_id moves only by a '
  'reviewed RELINK (fn_resolve_guardian_link_review) or an audited UNLINK by a Super Admin / answering Hostel '
  'Admin; otherwise 42501 GUARDIAN_RELINK_REVIEW_REQUIRED. Self-service edits stay limited to name, email, '
  'occupation and address.';
