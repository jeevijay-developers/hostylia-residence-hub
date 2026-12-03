import { BOTTOM_NAV, CENTER_NAV, SIDEBAR_NAV, type NavItem } from "@/lib/dashboard-nav";
import { useWardenPermissions } from "@/lib/staff-scope";

// Finance keys the "Finance" sidebar item's synthetic "finance_any" module
// resolves against — not a real `role_assignments.permissions` entry, just
// "show the Finance nav item if any one of these is granted" (the landing
// page at /warden/finance then filters its own cards per-key).
const FINANCE_ANY_KEYS = ["fee_plans_view", "invoices_view", "payments_view", "refunds"];

export interface WardenNav {
  /** Permitted sidebar items (desktop sidebar + Ctrl K search). */
  navItems: NavItem[];
  /** Permitted mobile bottom-bar items. */
  bottomItems: NavItem[];
  /** The bottom bar's centre action (Attendance), when permitted. */
  centerItem: NavItem | undefined;
  /**
   * Permitted sidebar modules that are not on the mobile bottom bar (bottom
   * items + centre action): Allocations, Finance, Notices, Mess, Staff, Reports
   * — each only when granted. Shown in the mobile avatar menu's "Tools" group
   * and the Daily Brief's "Quick access" grid.
   */
  secondaryItems: NavItem[];
  /** True while the role / permission bag is still resolving. */
  isLoading: boolean;
}

/**
 * The Warden's permission-filtered navigation, in one place so the layout
 * (sidebar, bottom bar, avatar menu) and the Daily Brief "Quick access" grid
 * never drift apart. "No module tag = always visible"; a module tag gates on
 * the matching PermissionKey via useWardenPermissions (incl. the synthetic
 * "finance_any" / "gate_any" keys). UX only — RLS and each route's
 * StaffModuleGuard remain the real boundary.
 */
export function useWardenNav(): WardenNav {
  const { can: canModule, isLoading } = useWardenPermissions();
  const moduleFilter = (item: NavItem) => {
    if (!item.module) return true;
    if (item.module === "finance_any") return FINANCE_ANY_KEYS.some((k) => canModule(k));
    return canModule(item.module);
  };
  const navItems = (SIDEBAR_NAV.WARDEN ?? []).filter(moduleFilter);
  const bottomItems = (BOTTOM_NAV.WARDEN ?? []).filter(moduleFilter);
  const rawCenter = CENTER_NAV.WARDEN;
  const centerItem = rawCenter && moduleFilter(rawCenter) ? rawCenter : undefined;

  const bottomTargets = new Set([...bottomItems.map((i) => i.to), centerItem?.to]);
  const secondaryItems = navItems.filter((item) => !bottomTargets.has(item.to));

  return { navItems, bottomItems, centerItem, secondaryItems, isLoading };
}

/** Permitted secondary modules (see `WardenNav.secondaryItems`). */
export function useWardenSecondaryNav(): NavItem[] {
  return useWardenNav().secondaryItems;
}
