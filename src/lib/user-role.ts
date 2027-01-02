import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type AppRole =
  "SUPER_ADMIN" | "HOSTEL_ADMIN" | "ACCOUNTANT" | "WARDEN" | "STUDENT" | "PARENT" | null;

export interface ResolvedRole {
  role: AppRole;
  tenantId: string | null;
  userId: string | null;
}

async function fetchResolvedRole(): Promise<ResolvedRole> {
  // The stored session, not getUser(): no Auth-server round-trip before the first screen. The
  // role checks below are database reads, so RLS / the RPCs still decide what comes back.
  const { data: sessionData } = await supabase.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) return { role: null, tenantId: null, userId: null };

  // Platform super admin — platform_role_assignments has no client-readable
  // RLS policy by design (service_role only); resolve via the SECURITY
  // DEFINER RPC instead of querying the table directly.
  const { data: isSuperAdmin } = await supabase.rpc("is_super_admin", {
    _user_id: user.id,
  });
  if (isSuperAdmin) {
    return { role: "SUPER_ADMIN", tenantId: null, userId: user.id };
  }

  // Active tenant membership + role via RPC
  const { data: memberships } = await supabase
    .from("tenant_memberships")
    .select("tenant_id")
    .eq("user_id", user.id)
    .eq("status", "ACTIVE")
    .order("created_at")
    .order("tenant_id");

  // Oldest first; a membership without a role must not hide the role held in another hostel
  // (same rule as resolvePostLoginDestination).
  for (const { tenant_id: tenantId } of memberships ?? []) {
    const { data: role } = await supabase.rpc("get_user_role", {
      p_user_id: user.id,
      p_tenant_id: tenantId,
    });
    // Same rule as resolvePostLoginDestination: a STUDENT role with no student
    // row linked to this user, but a real guardian link, is a parent.
    if (role === "STUDENT") {
      const [{ data: ownStudent }, { data: ownGuardian }] = await Promise.all([
        supabase
          .from("students")
          .select("id")
          .eq("profile_id", user.id)
          .is("deleted_at", null)
          .limit(1),
        supabase
          .from("guardians")
          .select("id")
          .eq("profile_id", user.id)
          .is("deleted_at", null)
          .limit(1),
      ]);
      if (!ownStudent?.length && ownGuardian?.length) {
        return { role: "PARENT", tenantId: null, userId: user.id };
      }
    }
    if (role) return { role: role as AppRole, tenantId, userId: user.id };
  }

  // Parent fallback — guardians are only readable once profile_id is linked
  // (RLS blocks phone-only lookups). Same for students below.
  const { data: guardianRows } = await supabase
    .from("guardians")
    .select("id")
    .eq("profile_id", user.id)
    .is("deleted_at", null)
    .limit(1);
  if (guardianRows && guardianRows.length > 0) {
    return { role: "PARENT", tenantId: null, userId: user.id };
  }

  const { data: studentRows } = await supabase
    .from("students")
    .select("id")
    .eq("profile_id", user.id)
    .is("deleted_at", null)
    .limit(1);
  if (studentRows && studentRows.length > 0) {
    return { role: "STUDENT", tenantId: null, userId: user.id };
  }

  return { role: null, tenantId: null, userId: user.id };
}

export function useResolvedRole() {
  return useQuery({
    queryKey: ["resolved-role"],
    queryFn: fetchResolvedRole,
    staleTime: 5 * 60_000,
  });
}
