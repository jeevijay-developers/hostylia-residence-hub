import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Activates the signed-in user's own pending invites (INVITED memberships, and inactive, unrevoked
 * role assignments in tenants where their membership is ACTIVE) through the SECURITY DEFINER RPC
 * `fn_activate_my_invites` (migration 20261208090050_s4_activate_invites_lockdown.sql, S4 fix).
 * That migration drops the "self activate …" UPDATE policies, which let any user rewrite their own
 * role_assignments row (role, tenant, permissions, revocation).
 *
 * `supabase` must be the caller's request-scoped client: the RPC acts for auth.uid() only.
 * Never throws — sign-in must not fail because activation hiccuped (previous behaviour).
 *
 * Until the migration is deployed the RPC does not exist (PGRST202); only then the legacy direct
 * updates run. Remove that fallback once the migration is live everywhere.
 */
export async function activateOwnInvites(supabase: SupabaseClient, userId: string): Promise<void> {
  try {
    // Not in the generated DB types until they are regenerated after the migration.
    const untyped = supabase as unknown as {
      rpc: (fn: string) => PromiseLike<{ error: { code?: string; message: string } | null }>;
    };
    const { error } = await untyped.rpc("fn_activate_my_invites");
    if (!error) return;
    if (error.code !== "PGRST202") {
      console.warn("fn_activate_my_invites failed", error.message);
      return;
    }

    const nowIso = new Date().toISOString();
    await supabase
      .from("tenant_memberships")
      .update({ status: "ACTIVE", joined_at: nowIso })
      .eq("user_id", userId)
      .eq("status", "INVITED");
    await supabase
      .from("role_assignments")
      .update({ is_active: true })
      .eq("user_id", userId)
      .eq("is_active", false)
      .is("revoked_at", null);
  } catch (e) {
    console.warn("activateOwnInvites failed", e);
  }
}
