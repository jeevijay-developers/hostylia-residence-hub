import {
  BarChart3,
  BedDouble,
  CalendarCheck,
  ClipboardList,
  DoorOpen,
  FileText,
  Footprints,
  IndianRupee,
  Megaphone,
  MessageSquareWarning,
  MessagesSquare,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Users,
  UtensilsCrossed,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import {
  STAFF_PERMISSION_CATALOG,
  countStaffPermissions,
  effectiveStaffPermissions,
  isStaffPermissionsCustomized,
  isStaffRole,
  type StaffPermissionBag,
  type StaffRole,
} from "@/schemas/staff-permissions";

/**
 * Staff list rows and how the permission catalog (src/schemas/staff-permissions.ts) is shown on the
 * Staff page: module icons, the Permissions column summary and the read-only Feature Access panel.
 * Which keys exist, which role they belong to and their defaults come only from the catalog.
 */

export { isStaffRole, type StaffRole };

export interface StaffRow {
  id: string;
  role: string;
  is_active: boolean;
  revoked_at: string | null;
  property_id?: string | null;
  block_id?: string | null;
  permissions?: StaffPermissionBag | null;
  profile?: { full_name?: string | null; email?: string | null; phone?: string | null } | null;
}

export type StaffStatus = "ACTIVE" | "INVITED" | "REVOKED";

/** Active = signed in and has access; Invited = never accepted; Revoked = access taken away. */
export function staffStatus(row: Pick<StaffRow, "is_active" | "revoked_at">): StaffStatus {
  if (row.revoked_at) return "REVOKED";
  return row.is_active ? "ACTIVE" : "INVITED";
}

export const STAFF_ROLE_LABEL: Record<string, string> = {
  HOSTEL_ADMIN: "Hostel admin",
  WARDEN: "Warden",
  ACCOUNTANT: "Accountant",
};

/** One icon per catalog module (UI only). */
const MODULE_ICON: Record<string, LucideIcon> = {
  students: Users,
  allocations: BedDouble,
  rooms_beds: BedDouble,
  attendance: CalendarCheck,
  complaints: MessageSquareWarning,
  gate_passes: DoorOpen,
  gate_events: Footprints,
  visitors: ShieldCheck,
  notices: Megaphone,
  mess_menus: UtensilsCrossed,
  feedback: MessagesSquare,
  refund_verification: ClipboardList,
  cash_collection: IndianRupee,
  fee_plans: FileText,
  invoices: Receipt,
  payments: Wallet,
  refunds: RotateCcw,
  reports: BarChart3,
};

export function staffModuleIcon(moduleId: string): LucideIcon {
  return MODULE_ICON[moduleId] ?? FileText;
}

/* ------------------------------------------------------------------ Feature Access summary */

export interface PermCategory {
  id: string;
  label: string;
  icon: LucideIcon;
  entries: { key: string; label: string; granted: boolean }[];
}

/**
 * The read-only Feature Access panel: one group per catalog module of the person's role, each
 * permission with its effective value (explicit override, else the role default) — the same answer
 * RLS gives. Nothing outside the role's catalog is listed.
 */
export function buildPermissionCategories(row: StaffRow): PermCategory[] {
  if (!isStaffRole(row.role)) return [];
  const effective = effectiveStaffPermissions(row.role, row.permissions);
  return STAFF_PERMISSION_CATALOG[row.role].flatMap((section) =>
    section.modules.map((mod) => ({
      id: mod.id,
      label: mod.label,
      icon: staffModuleIcon(mod.id),
      entries: mod.permissions.map((p) => ({
        key: p.key,
        label: p.label,
        granted: effective[p.key],
      })),
    })),
  );
}

/**
 * The table's Permissions column: "Role defaults · N of M" or "Customised · N of M", where M is the
 * number of permissions the role's editor shows and N how many of them are allowed.
 */
export function permissionSummary(row: StaffRow): {
  customised: boolean;
  label: string;
  allowed: number;
  total: number;
} {
  if (!isStaffRole(row.role)) return { customised: false, label: "—", allowed: 0, total: 0 };
  const { allowed, total } = countStaffPermissions(row.role, row.permissions);
  const customised = isStaffPermissionsCustomized(row.role, row.permissions);
  return {
    customised,
    allowed,
    total,
    label: `${customised ? "Customised" : "Role defaults"} · ${allowed} of ${total}`,
  };
}
