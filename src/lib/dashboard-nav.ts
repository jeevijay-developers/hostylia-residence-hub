import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Building2,
  Users,
  Wallet,
  MessageSquareWarning,
  UserCog,
  FileBarChart,
  Settings,
  FileText,
  CreditCard,
  LifeBuoy,
  Boxes,
  ClipboardList,
  CalendarCheck,
  DoorOpen,
  Utensils,
  Home,
  Receipt,
  Ticket,
  User,
  Activity,
  BellRing,
  BedDouble,
  ChartColumn,
  Headset,
  House,
  IndianRupee,
  TriangleAlert,
  UserPlus,
} from "lucide-react";

import type { AppRole } from "./user-role";

export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  /**
   * The permission key this item is gated on — for STUDENT, a `StudentModule`
   * (staff-scope.ts); for WARDEN/ACCOUNTANT, a `PermissionKey` from
   * admin.staff.tsx's custom-permission matrix (e.g. "attendance_view").
   * Omitted for items with no No-Access-able module (overview pages like
   * Home/Brief/Dashboard, and Students — every role already has Students
   * view by default, so there's no permission gap to gate on).
   */
  module?: string;
  /**
   * Rendered as a visible-but-disabled entry (lock icon). Clicking it shows
   * the lock message instead of navigating. Student KYC gate only — set by
   * student.tsx, never in the static nav config below.
   */
  locked?: boolean;
  /**
   * Optional group heading (e.g. "Residents"). Shells render consecutive items
   * with the same section under one heading; roles that set none keep the
   * plain flat list.
   */
  section?: string;
  /** Live count shown next to the label (see src/lib/nav-badges.ts). */
  badge?: NavBadgeKey;
}

export type NavBadgeKey = "complaints" | "finance" | "support";

/** A nav item is active on its own path and on any page beneath it. */
export function isNavItemActive(pathname: string, to: string) {
  return pathname === to || pathname.startsWith(`${to}/`);
}

/**
 * Role-aware navigation config. Extend here in later phases —
 * shells read this map and never hardcode items.
 */
export const SIDEBAR_NAV: Partial<Record<NonNullable<AppRole>, NavItem[]>> = {
  SUPER_ADMIN: [
    { label: "Dashboard", to: "/super-admin/dashboard", icon: LayoutDashboard },
    { label: "Tenants", to: "/super-admin/tenants", icon: Boxes },
    { label: "Plans", to: "/super-admin/plans", icon: ClipboardList },
    { label: "Billing", to: "/super-admin/billing", icon: CreditCard },
    { label: "Feature Flags", to: "/super-admin/feature-flags", icon: Activity },
    { label: "Support Tickets", to: "/super-admin/support-tickets", icon: Ticket },
    { label: "Impersonation", to: "/super-admin/impersonation", icon: LifeBuoy },
  ],
  HOSTEL_ADMIN: [
    { label: "Dashboard", to: "/admin/dashboard", icon: House, section: "Overview" },
    { label: "Properties", to: "/admin/properties", icon: Building2, section: "Overview" },
    { label: "Students", to: "/admin/students", icon: UserPlus, section: "Residents" },
    { label: "Allocations", to: "/admin/allocations", icon: BedDouble, section: "Residents" },
    { label: "Attendance", to: "/admin/attendance", icon: CalendarCheck, section: "Residents" },
    {
      label: "Finance",
      to: "/admin/finance",
      icon: IndianRupee,
      section: "Money",
      badge: "finance",
    },
    {
      label: "Complaints",
      to: "/admin/complaints",
      icon: TriangleAlert,
      section: "Operations",
      badge: "complaints",
    },
    {
      label: "Support",
      to: "/admin/support",
      icon: Headset,
      section: "Operations",
      badge: "support",
    },
    { label: "Notices", to: "/admin/notices", icon: BellRing, section: "Operations" },
    // D-ADMIN-GATE: wardens run the gate; the admin needs it for fallback / escalated passes.
    { label: "Gate", to: "/admin/gate", icon: DoorOpen, section: "Operations" },
    { label: "Staff", to: "/admin/staff", icon: UserCog, section: "Admin" },
    { label: "Reports", to: "/admin/reports", icon: ChartColumn, section: "Admin" },
    { label: "Settings", to: "/admin/settings", icon: Settings, section: "Admin" },
  ],
  ACCOUNTANT: [
    { label: "Dashboard", to: "/accountant/dashboard", icon: LayoutDashboard },
    { label: "Students", to: "/accountant/students", icon: Users },
    {
      label: "Fee Plans",
      to: "/accountant/fee-plans",
      icon: ClipboardList,
      module: "fee_plans_view",
    },
    { label: "Invoices", to: "/accountant/invoices", icon: FileText, module: "invoices_view" },
    { label: "Payments", to: "/accountant/payments", icon: CreditCard, module: "payments_view" },
    { label: "Refunds", to: "/accountant/refunds", icon: Receipt, module: "refunds" },
    { label: "Deposit Ledger", to: "/accountant/deposit-ledger", icon: Wallet },
    // No Attendance / Complaints / Gate / Notices / Mess: those keys are Warden-only in the staff
    // permission catalog (PRM1, src/schemas/staff-permissions.ts), so an Accountant can never be
    // granted them. The /accountant/* routes for them remain and refuse via StaffModuleGuard.
    { label: "Reports", to: "/accountant/reports", icon: FileBarChart, module: "reports_view" },
  ],
  WARDEN: [
    { label: "Brief", to: "/warden/daily-brief", icon: ClipboardList },
    { label: "Students", to: "/warden/students", icon: Users },
    {
      label: "Attendance",
      to: "/warden/attendance",
      icon: CalendarCheck,
      module: "attendance_view",
    },
    {
      label: "Complaints",
      to: "/warden/complaints",
      icon: MessageSquareWarning,
      module: "complaints",
    },
    { label: "Gate", to: "/warden/gate", icon: DoorOpen, module: "gate_any" },
    // Previously desktop-sidebar-invisible regardless of grant (only ever
    // reachable via the mobile "More" sheet, which stays suppressed for
    // Warden — see warden.tsx) — same existing /warden/* routes, now a real
    // sidebar entry gated on the same permission key the route itself
    // already enforces.
    {
      label: "Allocations",
      to: "/warden/allocations",
      icon: Boxes,
      module: "allocations_create",
    },
    // Cash collection only (owner decision 2026-12-09): the Warden's one finance entry, shown only
    // when the Hostel Admin turned on "Collect" (payments_create, which requires "View dues" —
    // synthetic key cash_collection checks both). Every other finance key is Accountant-only in the
    // staff permission catalog (PRM1, src/schemas/staff-permissions.ts); do not restore a general
    // "Finance" entry — /warden/finance only redirects here or shows no access.
    {
      label: "Collect payments",
      to: "/warden/invoices",
      icon: IndianRupee,
      module: "cash_collection",
    },
    { label: "Notices", to: "/warden/notices", icon: BellRing, module: "notices" },
    // Existing /warden/mess route (StaffModuleGuard mess_menus). Was only reachable from the
    // Daily Brief's menu card; listed here so it also shows in the sidebar and the mobile
    // avatar menu's "Tools" group, gated on the same key the route enforces.
    { label: "Mess", to: "/warden/mess", icon: Utensils, module: "mess_menus" },
    // No "Staff" entry (owner decision 2026-12-09): a property's only staff under the Hostel Admin
    // are its Accountant and Warden, and the roster is the Admin's (/admin/staff). The read-only
    // /warden/staff page was removed; do not restore it.
    { label: "Reports", to: "/warden/reports", icon: FileBarChart, module: "reports_view" },
  ],
  STUDENT: [
    { label: "Home", to: "/student/home", icon: Home },
    { label: "Fees", to: "/student/fees", icon: Receipt, module: "finance" },
    { label: "Refunds", to: "/student/refunds", icon: Wallet, module: "finance" },
    { label: "Attendance", to: "/student/attendance", icon: CalendarCheck, module: "attendance" },
    { label: "Gate Pass", to: "/student/gate-pass", icon: Ticket, module: "gate_passes" },
    { label: "Mess", to: "/student/mess", icon: Utensils, module: "mess" },
    {
      label: "Complaints",
      to: "/student/complaints",
      icon: MessageSquareWarning,
      module: "complaints",
    },
  ],
  PARENT: [
    { label: "Home", to: "/parent/overview", icon: Home },
    { label: "Attendance", to: "/parent/attendance", icon: CalendarCheck },
    { label: "Gate Pass", to: "/parent/gate-pass", icon: Ticket },
    { label: "Payments", to: "/parent/payments", icon: Receipt },
    { label: "Complaints", to: "/parent/complaints", icon: MessageSquareWarning },
  ],
};

export const BOTTOM_NAV: Partial<Record<NonNullable<AppRole>, NavItem[]>> = {
  ACCOUNTANT: [
    { label: "Dashboard", to: "/accountant/dashboard", icon: LayoutDashboard },
    { label: "Students", to: "/accountant/students", icon: Users },
    { label: "Invoices", to: "/accountant/invoices", icon: FileText, module: "invoices_view" },
    { label: "Refunds", to: "/accountant/refunds", icon: Receipt, module: "refunds" },
  ],
  WARDEN: [
    { label: "Brief", to: "/warden/daily-brief", icon: ClipboardList },
    { label: "Students", to: "/warden/students", icon: Users },
    {
      label: "Complaints",
      to: "/warden/complaints",
      icon: MessageSquareWarning,
      module: "complaints",
    },
    { label: "Gate", to: "/warden/gate", icon: DoorOpen, module: "gate_any" },
  ],
  STUDENT: [
    { label: "Home", to: "/student/home", icon: Home },
    { label: "Fees", to: "/student/fees", icon: Receipt, module: "finance" },
    { label: "Mess", to: "/student/mess", icon: Utensils, module: "mess" },
    {
      label: "Complaints",
      to: "/student/complaints",
      icon: MessageSquareWarning,
      module: "complaints",
    },
  ],
  PARENT: [
    { label: "Home", to: "/parent/overview", icon: Home },
    { label: "Gate Pass", to: "/parent/gate-pass", icon: Ticket },
    { label: "Payments", to: "/parent/payments", icon: Receipt },
    { label: "Complaints", to: "/parent/complaints", icon: MessageSquareWarning },
  ],
};

/**
 * Secondary features surfaced inside the mobile "More" sheet — routes that
 * exist and are role-accessible but don't fit in the 5-item bottom bar.
 * Used by ACCOUNTANT, STUDENT and WARDEN today.
 */
export const MORE_NAV: Partial<Record<NonNullable<AppRole>, NavItem[]>> = {
  ACCOUNTANT: [
    {
      label: "Fee Plans",
      to: "/accountant/fee-plans",
      icon: ClipboardList,
      module: "fee_plans_view",
    },
    { label: "Refunds", to: "/accountant/refunds", icon: Receipt, module: "refunds" },
    { label: "Deposit Ledger", to: "/accountant/deposit-ledger", icon: Wallet },
    // No Attendance / Complaints / Gate / Notices / Mess: those keys are Warden-only in the staff
    // permission catalog (PRM1, src/schemas/staff-permissions.ts), so an Accountant can never be
    // granted them. The /accountant/* routes for them remain and refuse via StaffModuleGuard.
    { label: "Reports", to: "/accountant/reports", icon: FileBarChart, module: "reports_view" },
  ],
  WARDEN: [
    { label: "Gate", to: "/warden/gate", icon: DoorOpen, module: "gate_any" },
    { label: "Mess", to: "/warden/mess", icon: Utensils, module: "mess_menus" },
    { label: "Notices", to: "/warden/notices", icon: BellRing, module: "notices" },
    {
      label: "Allocations",
      to: "/warden/allocations",
      icon: CalendarCheck,
      module: "allocations_create",
    },
    { label: "Reports", to: "/warden/reports", icon: FileBarChart, module: "reports_view" },
  ],
  STUDENT: [
    { label: "Notices", to: "/student/notices", icon: BellRing, module: "notices" },
    { label: "Refunds", to: "/student/refunds", icon: Wallet, module: "finance" },
  ],
};

/**
 * The single center-action item for Student's floating bottom-nav button.
 * Module-filtering is applied the same way as BOTTOM_NAV items in student.tsx.
 */
export const CENTER_NAV: Partial<Record<NonNullable<AppRole>, NavItem>> = {
  ACCOUNTANT: {
    label: "Payments",
    to: "/accountant/payments",
    icon: CreditCard,
    module: "payments_view",
  },
  WARDEN: {
    label: "Attendance",
    to: "/warden/attendance",
    icon: CalendarCheck,
    module: "attendance_view",
  },
  STUDENT: { label: "Gate Pass", to: "/student/gate-pass", icon: Ticket, module: "gate_passes" },
  PARENT: { label: "Attendance", to: "/parent/attendance", icon: CalendarCheck },
};

export const NOTIFICATION_ICON = BellRing;
