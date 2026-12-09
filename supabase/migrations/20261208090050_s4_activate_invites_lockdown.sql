-- =============================================================================
-- S4 (Mobile v2 backend contract section 3 / B5a): invite activation lockdown. Deployed FIRST.
--
-- Before: the UPDATE policies "self activate tenant_memberships" and "self activate role_assignments"
-- let any signed-in user with an assignment row rewrite it (role / tenant / property / permissions /
-- revocation), i.e. self-escalate into HOSTEL_ADMIN or a tenant-wide WARDEN. Every SECURITY DEFINER
-- function added later in this batch (fn_decide_gate_pass, fn_scan_gate_pass, notice and guardian
-- helpers, ...) trusts is_hostel_admin / warden_can_write_scope, so this file sorts before all of them
-- (20261208090050, after only the B0 capability table) and closes the hole before they exist.
--
-- 1. is_hostel_admin / warden_can_write_scope additionally require revoked_at IS NULL. Staff
--    revocation sets is_active=false and revoked_at together (revokeStaff), so today this changes no
--    result (live check 2026-12-07: 0 rows with revoked_at set and is_active true); it makes the two
--    helpers robust against a revoked row being reactivated. Same signature, language, volatility and
--    security as before; CREATE OR REPLACE keeps the existing grants.
--
-- 2. fn_activate_my_invites() -> jsonb (authenticated). Replaces the two policies. For auth.uid() only:
--      * tenant_memberships INVITED (and not revoked) -> ACTIVE, joined_at = coalesce(joined_at, now());
--      * role_assignments is_active false -> true where revoked_at IS NULL AND the user's membership
--        of that tenant is ACTIVE (so a SUSPENDED / REVOKED member's pending role stays inactive).
--    "is_active=false AND revoked_at IS NULL" is exactly a pending invite.
--    Web activateMyInvites (admin-staff.functions.ts) and activateInvitesForUser
--    (post-login.functions.ts, src/lib/activate-invites.ts) call this RPC. Deploy this migration
--    BEFORE that web change ships: the web code needs the RPC, and after the policy drop the old
--    direct updates would silently update 0 rows.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Role helpers ignore revoked assignments
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_hostel_admin(_user_id uuid, _tenant_id uuid, _property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments
    WHERE user_id = _user_id AND tenant_id = _tenant_id AND is_active = true
      AND revoked_at IS NULL
      AND role = 'HOSTEL_ADMIN'::app_role
      AND (property_id IS NULL OR property_id = _property_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.warden_can_write_scope(
  _user_id uuid, _tenant_id uuid, _property_id uuid, _block_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments ra
    WHERE ra.user_id = _user_id AND ra.tenant_id = _tenant_id AND ra.role = 'WARDEN'
      AND ra.is_active = true
      AND ra.revoked_at IS NULL
      AND (ra.property_id IS NULL OR ra.property_id = _property_id)
      AND (ra.block_id IS NULL OR ra.block_id = _block_id)
  );
$$;

-- -----------------------------------------------------------------------------
-- 2. S4: fn_activate_my_invites + drop the self-update policies
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_activate_my_invites()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid         uuid := auth.uid();
  v_memberships integer := 0;
  v_roles       integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  UPDATE public.tenant_memberships m
     SET status = 'ACTIVE', joined_at = coalesce(m.joined_at, now())
   WHERE m.user_id = v_uid
     AND m.status = 'INVITED'
     AND m.revoked_at IS NULL;
  GET DIAGNOSTICS v_memberships = ROW_COUNT;

  UPDATE public.role_assignments ra
     SET is_active = true
   WHERE ra.user_id = v_uid
     AND ra.is_active = false
     AND ra.revoked_at IS NULL
     AND EXISTS (SELECT 1 FROM public.tenant_memberships m
                  WHERE m.user_id = v_uid AND m.tenant_id = ra.tenant_id AND m.status = 'ACTIVE');
  GET DIAGNOSTICS v_roles = ROW_COUNT;

  RETURN jsonb_build_object('memberships_activated', v_memberships, 'roles_activated', v_roles);
END $$;

REVOKE ALL ON FUNCTION public.fn_activate_my_invites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_activate_my_invites() TO authenticated, service_role;

DROP POLICY IF EXISTS "self activate tenant_memberships" ON public.tenant_memberships;
DROP POLICY IF EXISTS "self activate role_assignments" ON public.role_assignments;

INSERT INTO public.backend_capabilities (key) VALUES ('S4') ON CONFLICT DO NOTHING;
