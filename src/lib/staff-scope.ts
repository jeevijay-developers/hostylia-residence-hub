import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useResolvedRole } from "@/lib/user-role";
import { resolveWardenPermission } from "@/lib/warden-permissions";
import { isStaffRole, resolveStaffPermission } from "@/schemas/staff-permissions";

/**
 * Returns the property scope for the current staff user (any role assigned a
 * property — Warden, Accountant, or Hostel Admin). Falls back to the Zustand
 * active property (for Hostel Admin, who can switch between all of a
 * tenant's properties) or the first property their own `role_assignments`
 * row is scoped to (RLS: "own role_assignments readable", `user_id =
 * auth.uid()` — works identically for every role, no per-role filter here).
 *
 * `tenantId` is optional (and unfiltered when omitted) for backward
 * compatibility with existing callers, but should be passed whenever it's
 * available: a staff member can hold `role_assignments` rows across more
 * than one tenant (re-invited, a second demo property, a stale duplicate
 * grant, etc.), and without a tenant filter this picks the most-recently
 * -granted row *for that user_id regardless of tenant* — which can resolve a
 * property belonging to a different tenant than the one the rest of the app
 * (sidebar, dashboard, `useResolvedRole`) currently has them signed into.
 * That property then legitimately has zero rows for whatever's being
 * queried (invoices, students, ...), which just looks like "data missing"
 * rather than a permissions error, since RLS itself is satisfied — the
 * property really is one this user is assigned to, just the wrong tenant's.
 */
export function useMyStaffProperty(
  userId: string | null | undefined,
  fallbackId?: string | null,
  tenantId?: string | null,
) {
  return useQuery({
    queryKey: ["my-staff-property", userId, fallbackId, tenantId],
    enabled: !!userId,
    queryFn: async () => {
      if (fallbackId) return fallbackId;
      let q = supabase
        .from("role_assignments")
        .select("property_id")
        .eq("user_id", userId!)
        .eq("is_active", true)
        .not("property_id", "is", null)
        .order("granted_at", { ascending: false })
        .limit(1);
      if (tenantId) q = q.eq("tenant_id", tenantId);
      const { data } = await q;
      return data?.[0]?.property_id ?? null;
    },
  });
}

/**
 * Convenience wrapper for Accountant pages: resolves the signed-in
 * Accountant's authorized property automatically via `useMyStaffProperty`,
 * instead of relying on the Zustand `activePropertyId` store — that store is
 * only ever populated by `PropertySwitcher` (Hostel-Admin-only UI), so
 * Accountant pages that read it directly always saw `null` and got stuck on
 * "Choose a property first" even when the Accountant has a real, RLS-scoped
 * property assignment. Every Accountant page should use this instead of
 * `usePropertyStore` directly.
 */
export function useAccountantProperty() {
  const { data: role } = useResolvedRole();
  const propQ = useMyStaffProperty(role?.userId, undefined, role?.tenantId);
  return { propertyId: propQ.data ?? null, isLoading: propQ.isLoading };
}

/**
 * A Warden's own effective per-module permission overrides, read straight
 * from their `role_assignments` row (RLS already allows reading your own
 * row — same as useMyStaffProperty above). Client-side UI gating only, to
 * hide Create/Edit/Delete affordances the backend would reject anyway — the
 * real enforcement is the can_view / can_create / can_edit / can_delete
 * RLS functions, not this hook.
 */
export function useWardenPermissions() {
  const { data: role, isLoading: roleLoading } = useResolvedRole();
  const q = useQuery({
    queryKey: ["my-warden-permissions", role?.userId, role?.tenantId],
    enabled: !!role?.userId && !!role?.tenantId && role.role === "WARDEN",
    queryFn: async () => {
      const { data } = await supabase
        .from("role_assignments")
        .select("property_id, block_id, permissions")
        .eq("user_id", role!.userId!)
        .eq("tenant_id", role!.tenantId!)
        .eq("role", "WARDEN")
        .eq("is_active", true)
        .order("granted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
  });
  const permissions = (q.data?.permissions ?? {}) as Record<string, boolean>;
  // Shared with the Admin Feature Access panel / Customize Permissions dialog —
  // see warden-permissions.ts for the rules (they mirror the SQL checkers).
  function can(key: string): boolean {
    // Synthetic key (not stored) — same meaning as the Accountant's below: the Gate page
    // hosts Gate Pass and Visitors, so either grant shows it.
    if (key === "gate_any") return can("gate_passes_view") || can("visitors_view");
    // Synthetic key (not stored): Cash collection is usable only with both keys — "Collect"
    // (payments_create) and "View dues" (invoices_view), which the database makes it require.
    if (key === "cash_collection") return can("payments_create") && can("invoices_view");
    // Synthetic key (not stored): the Finance entry shows for any Warden finance key
    // (same set as wardenHasAnyFinance in finance-access.ts). Every write key requires its View key,
    // so the View keys (+ refunds, which requires payments_view) cover them all.
    if (key === "finance_any") {
      return (
        can("invoices_view") || can("payments_view") || can("fee_plans_view") || can("refunds")
      );
    }
    return resolveWardenPermission(permissions, key, { forUi: true });
  }
  return {
    can,
    propertyId: q.data?.property_id ?? null,
    blockId: q.data?.block_id ?? null,
    // The permissions query stays disabled until the role resolves, so include the role's
    // own loading state — otherwise `can()` would briefly answer from the empty default bag.
    isLoading: roleLoading || q.isLoading,
  };
}

/**
 * An Accountant's own effective permissions — same shape as useWardenPermissions
 * above, resolved through the staff permission catalog
 * (src/schemas/staff-permissions.ts, mirrored by the database): only finance keys
 * and Reports exist for an Accountant, an explicit value wins, an absent key is
 * the Accountant default, and any operational key (attendance, gate, students
 * add / edit, …) is always false. Client-side UI gating only;
 * can_manage_()/can_view_() RLS is the real enforcement.
 */
export function useAccountantPermissions() {
  const { data: role } = useResolvedRole();
  const q = useQuery({
    queryKey: ["my-accountant-permissions", role?.userId, role?.tenantId],
    enabled: !!role?.userId && !!role?.tenantId && role.role === "ACCOUNTANT",
    queryFn: async () => {
      const { data } = await supabase
        .from("role_assignments")
        .select("property_id, block_id, permissions")
        .eq("user_id", role!.userId!)
        .eq("tenant_id", role!.tenantId!)
        .eq("role", "ACCOUNTANT")
        .eq("is_active", true)
        .order("granted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
  });
  const permissions = q.data?.permissions ?? {};
  function can(key: string): boolean {
    // Synthetic key (not stored): the Gate page hosts both Gate Pass and
    // Visitors, so either grant shows it; each tab/action is still gated by
    // its own key via RLS.
    if (key === "gate_any") return can("gate_passes_view") || can("visitors_view");
    return resolveStaffPermission("ACCOUNTANT", permissions, key);
  }
  return {
    can,
    propertyId: q.data?.property_id ?? null,
    blockId: q.data?.block_id ?? null,
    isLoading: q.isLoading,
  };
}

/**
 * Role-aware wrapper for operational pages shared between Warden and
 * Accountant (attendance, complaints, gate, notices, mess, students) — resolves
 * `can()` / property / block from whichever staff role is signed in, so the
 * same page component enforces the Admin-granted keys for either role. Both
 * underlying queries are role-gated, so only the matching one actually runs.
 */
export function useStaffPermissions() {
  const { data: role } = useResolvedRole();
  const warden = useWardenPermissions();
  const accountant = useAccountantPermissions();
  return role?.role === "ACCOUNTANT" ? accountant : warden;
}

// Modules without a real write action for students today (Attendance,
// Notices are read-only) only ever expose Read/No Access — there's no
// `edit` key for them, `can()` below just returns `false` for that verb.
export type StudentModule =
  "profile" | "attendance" | "complaints" | "notices" | "finance" | "gate_passes" | "mess";

const STUDENT_VIEW_ONLY_MODULES = new Set<StudentModule>(["attendance", "notices"]);

/**
 * The signed-in student's own effective per-module permission overrides —
 * same shape/defaults as the migration's `has_student_permission_for_user`
 * SQL function (20260821060645_student_module_permissions.sql): an absent
 * key means "allowed" (both view and edit), so an unconfigured student sees
 * no behavior change. Client-side UI gating only, to hide/redirect around
 * views and actions the backend would reject anyway — the real enforcement
 * is the can_student_view_ and can_student_edit_ RLS functions, not this hook.
 */
export function useStudentPermissions() {
  const { data: role } = useResolvedRole();
  const q = useQuery({
    queryKey: ["my-student-permissions", role?.userId, role?.tenantId],
    enabled: !!role?.userId && !!role?.tenantId && role.role === "STUDENT",
    queryFn: async () => {
      const { data } = await supabase
        .from("role_assignments")
        .select("permissions")
        .eq("user_id", role!.userId!)
        .eq("tenant_id", role!.tenantId!)
        .eq("role", "STUDENT")
        .eq("is_active", true)
        .order("granted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
  });
  const permissions = (q.data?.permissions ?? {}) as Record<string, boolean>;
  function can(module: StudentModule, verb: "view" | "edit"): boolean {
    if (verb === "edit" && STUDENT_VIEW_ONLY_MODULES.has(module)) return false;
    const key = `student_${module}_${verb}`;
    const override = permissions[key];
    return override !== undefined ? override : true;
  }
  return { can, isLoading: q.isLoading };
}

/**
 * Generic "does the current staff member have this permission key" resolver
 * — HOSTEL_ADMIN is always true (unconditional, matches every RLS checker
 * function); a Warden / Accountant is resolved through the staff permission
 * catalog (explicit value, else the role default, never a key outside the
 * role's catalog). `defaultValue` only applies to any other role. Client-side
 * UI gating only — the real enforcement is the RLS function backing `key`.
 */
export function useMyPermission(key: string, defaultValue: boolean): boolean {
  const { data: role } = useResolvedRole();
  const q = useQuery({
    queryKey: ["my-permission-override", role?.userId, role?.tenantId, role?.role],
    enabled:
      !!role?.userId && !!role?.tenantId && (role.role === "WARDEN" || role.role === "ACCOUNTANT"),
    queryFn: async () => {
      const { data } = await supabase
        .from("role_assignments")
        .select("permissions")
        .eq("user_id", role!.userId!)
        .eq("tenant_id", role!.tenantId!)
        .eq("role", role!.role!)
        .eq("is_active", true)
        .order("granted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data ?? null;
    },
  });
  if (role?.role === "HOSTEL_ADMIN") return true;
  if (role?.role && isStaffRole(role.role)) {
    return resolveStaffPermission(role.role, q.data?.permissions, key);
  }
  const override = (q.data?.permissions as Record<string, boolean> | undefined)?.[key];
  return override !== undefined ? override : defaultValue;
}
