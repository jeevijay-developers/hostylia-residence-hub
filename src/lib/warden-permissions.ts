/**
 * The Warden effective-permission resolver used for UI gating (useWardenPermissions, the Warden nav,
 * StaffModuleGuard). It is a thin layer over the staff permission catalog
 * (src/schemas/staff-permissions.ts), which mirrors the database rule in
 * private.staff_permission_allowed() (20261209090100_staff_permission_catalog.sql), so "does this
 * Warden have key X?" is answered the same way RLS answers it. RLS remains the real enforcement.
 *
 * Rules (for a WARDEN row; HOSTEL_ADMIN is unconditional and never customised):
 *  1. Only keys in the Warden catalog count; any other key is false. The only finance keys a Warden
 *     can hold are the optional Cash collection pair — "View dues" (invoices_view) and "Collect"
 *     (payments_create, which requires invoices_view) — both off by default (owner decision
 *     2026-12-09). useWardenPermissions' synthetic "cash_collection" key is true only with both.
 *  2. An explicit `true` / `false` in role_assignments.permissions wins.
 *  3. An absent key is the Warden default (Students view / add / edit, Attendance, Complaints, Gate
 *     passes, Gate log, Visitors, read-only Allocations and Rooms & beds; everything else off).
 *  4. UI only: the Allocations and Rooms & beds pages stay hidden unless the read key is stored
 *     explicitly (the backend keeps the read on by default for the student-detail room / bed lookup).
 *     A customised bag is always stored complete (PRM1), so in practice these pages open once the
 *     Admin customises the Warden with View on, and stay hidden on role defaults. The catalog
 *     descriptions of Allocations / Rooms & beds (src/schemas/staff-permissions.ts) tell the Admin
 *     this, so the editor and the Warden's menu never disagree silently; mobile V13 keeps Vacancy
 *     hidden on role defaults the same way (src/features/permissions/warden.ts).
 */

import { resolveStaffPermission } from "@/schemas/staff-permissions";

export type WardenPermissionBag = Partial<Record<string, boolean>> | null | undefined;

// Backend-on read-only keys whose Warden *pages* are hidden by default (UI gating only).
const UI_HIDDEN_BACKEND_READS = new Set(["allocations_view", "rooms_beds_view"]);

/**
 * Effective Warden permission for `key`. `forUi` additionally hides the Allocations /
 * Rooms-Beds pages unless granted explicitly (the backend still allows their read-only data).
 */
export function resolveWardenPermission(
  bag: WardenPermissionBag,
  key: string,
  opts?: { forUi?: boolean },
): boolean {
  if (opts?.forUi && UI_HIDDEN_BACKEND_READS.has(key) && typeof bag?.[key] !== "boolean") {
    return false;
  }
  return resolveStaffPermission("WARDEN", bag, key);
}
