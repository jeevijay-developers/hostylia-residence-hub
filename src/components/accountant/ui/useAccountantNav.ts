import { BOTTOM_NAV, CENTER_NAV, MORE_NAV, SIDEBAR_NAV, type NavItem } from "@/lib/dashboard-nav";
import { useAccountantPermissions } from "@/lib/staff-scope";

export interface AccountantNav {
  /** Permitted sidebar items (desktop sidebar + Ctrl K search). */
  navItems: NavItem[];
  /** Permitted mobile bottom-bar items (Dashboard, Students, Invoices, Refunds). */
  bottomItems: NavItem[];
  /** The bottom bar's centre action (Payments), when permitted. */
  centerItem: NavItem | undefined;
  /**
   * Permitted secondary modules that are not on the mobile bottom bar (bottom
   * items + centre action): Fee Plans, Deposit Ledger, Attendance, Complaints,
   * Gate, Notices, Mess, Reports — each only when granted. Shown in the mobile
   * avatar menu's "Tools" group (and available to the Dashboard for a quick
   * access grid).
   */
  secondaryItems: NavItem[];
  /** True while the permission bag is still resolving. */
  isLoading: boolean;
}

/**
 * The Accountant's permission-filtered navigation, in one place so the layout
 * (sidebar, bottom bar, avatar menu) and any in-page quick-access grid never
 * drift apart. Same filter accountant.tsx has always applied: "no module tag =
 * always visible"; a module tag gates on the matching PermissionKey via
 * useAccountantPermissions (incl. the synthetic "gate_any" key). UX only — RLS
 * and each route's StaffModuleGuard remain the real boundary.
 */
export function useAccountantNav(): AccountantNav {
  const { can: canModule, isLoading } = useAccountantPermissions();
  const moduleFilter = (item: NavItem) => !item.module || canModule(item.module);
  const navItems = (SIDEBAR_NAV.ACCOUNTANT ?? []).filter(moduleFilter);
  const bottomItems = (BOTTOM_NAV.ACCOUNTANT ?? []).filter(moduleFilter);
  const rawCenter = CENTER_NAV.ACCOUNTANT;
  const centerItem = rawCenter && moduleFilter(rawCenter) ? rawCenter : undefined;

  // The former hamburger-drawer list: MORE_NAV, permission-filtered, minus
  // anything already reachable from the bottom bar or its centre action.
  const bottomTargets = new Set([...bottomItems.map((i) => i.to), centerItem?.to]);
  const secondaryItems = (MORE_NAV.ACCOUNTANT ?? [])
    .filter(moduleFilter)
    .filter((item) => !bottomTargets.has(item.to));

  return { navItems, bottomItems, centerItem, secondaryItems, isLoading };
}

/** Permitted secondary modules (see `AccountantNav.secondaryItems`). */
export function useAccountantSecondaryNav(): NavItem[] {
  return useAccountantNav().secondaryItems;
}
