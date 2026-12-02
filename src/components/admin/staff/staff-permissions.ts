import {
  Bell,
  BedDouble,
  CalendarCheck,
  DoorOpen,
  FileText,
  Megaphone,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

import { resolveWardenPermission } from "@/lib/warden-permissions";

/**
 * Staff permission keys, the Add / Edit staff permission editors and the read-only Feature Access
 * summary. The keys mirror the RLS / has_role_permission keys (see src/lib/warden-permissions.ts
 * for the Warden defaults); this file only decides how they are shown and edited.
 */

export type StaffRole = "WARDEN" | "ACCOUNTANT";

export type PermissionKey =
  | "fee_plans_view"
  | "fee_plans_create"
  | "fee_plans_edit"
  | "fee_plans_delete"
  | "payments_view"
  | "payments_create"
  | "payments_edit"
  | "payments_delete"
  | "refunds"
  | "invoices_view"
  | "invoices_create"
  | "invoices_edit"
  | "invoices_delete"
  | "complaints"
  | "gate_events"
  | "notices"
  | "mess_menus"
  | "feedback"
  | "students_view"
  | "students_create"
  | "students_edit"
  | "students_delete"
  | "allocations_view"
  | "allocations_create"
  | "allocations_edit"
  | "rooms_beds_view"
  | "rooms_beds_edit"
  | "rooms_beds_create"
  | "rooms_beds_delete"
  | "attendance_view"
  | "attendance_create"
  | "attendance_edit"
  | "attendance_delete"
  | "gate_passes_view"
  | "gate_passes_create"
  | "gate_passes_edit"
  | "gate_passes_delete"
  | "visitors_view"
  | "visitors_create"
  | "visitors_edit"
  | "visitors_delete"
  | "reports_view";

export type StaffPermissions = Partial<Record<PermissionKey, boolean>>;

export interface StaffRow {
  id: string;
  role: string;
  is_active: boolean;
  revoked_at: string | null;
  property_id?: string | null;
  block_id?: string | null;
  permissions?: StaffPermissions | null;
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

export function isStaffRole(v: string): v is StaffRole {
  return v === "WARDEN" || v === "ACCOUNTANT";
}

export interface PermissionItem {
  keys: PermissionKey[];
  label: string;
  helper?: string;
}

const FINANCE_PERMISSION_ITEMS: PermissionItem[] = [
  { keys: ["fee_plans_view"], label: "View Fee Plans" },
  { keys: ["fee_plans_create"], label: "Create Fee Plans" },
  { keys: ["fee_plans_edit"], label: "Edit Fee Plans" },
  { keys: ["fee_plans_delete"], label: "Delete Fee Plans" },
  {
    keys: ["invoices_view"],
    label: "View Invoices",
    helper: "Also covers viewing receipts and aging/DSO reports.",
  },
  { keys: ["invoices_create"], label: "Create Invoices" },
  {
    keys: ["invoices_edit"],
    label: "Edit Invoices",
    helper: "Also covers GST invoicing fields and discounts/waivers.",
  },
  { keys: ["invoices_delete"], label: "Delete Invoices" },
  { keys: ["payments_view"], label: "View Payments" },
  { keys: ["payments_create"], label: "Record Cash/Cheque Payments" },
  { keys: ["payments_edit"], label: "Edit Payments" },
  { keys: ["payments_delete"], label: "Delete Payments" },
  { keys: ["refunds"], label: "Refunds" },
];

// One checkbox = full manage (all 4 verbs together) for these — matches the "one flag covered
// every verb" shape these resources always had for the role that already owns them by default
// (Warden); an Accountant opting in gets the same all-or-nothing grant.
const MESS_MENU_PERMISSION_ITEM: PermissionItem = {
  keys: ["mess_menus"],
  label: "Manage Mess Menu",
  helper: "Also covers menu items and headcount.",
};

const OPERATIONAL_PERMISSION_ITEMS: PermissionItem[] = [
  {
    keys: ["attendance_view", "attendance_create", "attendance_edit", "attendance_delete"],
    label: "Manage Attendance",
  },
  { keys: ["complaints"], label: "Manage Complaints" },
  {
    keys: ["gate_passes_view", "gate_passes_create", "gate_passes_edit", "gate_passes_delete"],
    label: "Manage Gate Pass/Out-Pass",
  },
  { keys: ["gate_events"], label: "Manage Gate Events" },
  {
    keys: ["visitors_view", "visitors_create", "visitors_edit", "visitors_delete"],
    label: "Manage Visitors",
  },
  { keys: ["notices"], label: "Manage Notices" },
  MESS_MENU_PERMISSION_ITEM,
  { keys: ["feedback"], label: "Manage Feedback" },
];

const STUDENT_PERMISSION_ITEMS_FOR_ACCOUNTANT: PermissionItem[] = [
  { keys: ["students_create"], label: "Create Students" },
  { keys: ["students_edit"], label: "Edit Students" },
  { keys: ["students_delete"], label: "Delete Students" },
];

export type Verb = "view" | "create" | "edit" | "delete";
export const VERB_LABEL: Record<Verb, string> = {
  view: "Read",
  create: "Create",
  edit: "Update",
  delete: "Delete",
};
export const GRID_VERBS: Verb[] = ["view", "create", "edit", "delete"];

export interface ModuleGridRow {
  id: string;
  label: string;
  helper?: string;
  verbs: Partial<Record<Verb, PermissionKey>>;
}

/** The Warden per-module Read/Create/Update/Delete grid — only verbs with a real RLS-enforced
 * action get a checkbox (Complaints has no staff Create, Notices has no Delete, …). */
export const WARDEN_MODULE_GRID: ModuleGridRow[] = [
  {
    id: "students",
    label: "Students",
    verbs: {
      view: "students_view",
      create: "students_create",
      edit: "students_edit",
      delete: "students_delete",
    },
  },
  {
    id: "allocations",
    label: "Allocations",
    helper: "No Delete — allocations are closed via status change, never deleted.",
    verbs: { view: "allocations_view", create: "allocations_create", edit: "allocations_edit" },
  },
  {
    id: "attendance",
    label: "Attendance",
    verbs: {
      view: "attendance_view",
      create: "attendance_create",
      edit: "attendance_edit",
      delete: "attendance_delete",
    },
  },
  {
    id: "complaints",
    label: "Complaints",
    helper:
      "Read and Update share one permission — students raise complaints, staff never create or delete them.",
    verbs: { view: "complaints", edit: "complaints" },
  },
  {
    id: "rooms_beds",
    label: "Rooms / Beds",
    helper: "Also covers Blocks and Floors.",
    verbs: {
      view: "rooms_beds_view",
      create: "rooms_beds_create",
      edit: "rooms_beds_edit",
      delete: "rooms_beds_delete",
    },
  },
  {
    id: "gate_passes",
    label: "Gate Pass",
    verbs: {
      view: "gate_passes_view",
      create: "gate_passes_create",
      edit: "gate_passes_edit",
      delete: "gate_passes_delete",
    },
  },
  {
    id: "visitors",
    label: "Visitors",
    verbs: {
      view: "visitors_view",
      create: "visitors_create",
      edit: "visitors_edit",
      delete: "visitors_delete",
    },
  },
  {
    id: "notices",
    label: "Notices",
    helper: "Read and Create share one permission — Update/Delete aren't staff-manage actions.",
    verbs: { view: "notices", create: "notices" },
  },
  {
    id: "reports",
    label: "Reports",
    helper: "Controls whether the Reports section is shown at all.",
    verbs: { view: "reports_view" },
  },
];

export const WARDEN_GRID_KEYS: PermissionKey[] = Array.from(
  new Set(WARDEN_MODULE_GRID.flatMap((row) => Object.values(row.verbs))),
);

// Keys a Warden already has unconditionally — "Customize Permissions" must seed these true, not
// blanket-false, or turning it on would look like revoking everything.
const WARDEN_GRID_DEFAULT_FALSE = new Set<PermissionKey>([
  "students_delete",
  "rooms_beds_create",
  "rooms_beds_delete",
]);

/** Mess Menu is one all-or-nothing flag, so it sits in the flat checklist, not the grid. */
export function permissionItemsForRole(role: StaffRole): PermissionItem[] {
  return role === "WARDEN"
    ? [MESS_MENU_PERMISSION_ITEM, ...FINANCE_PERMISSION_ITEMS]
    : [...OPERATIONAL_PERMISSION_ITEMS, ...STUDENT_PERMISSION_ITEMS_FOR_ACCOUNTANT];
}

/** Every key the editor shows for a role. */
export function editableKeysForRole(role: StaffRole): PermissionKey[] {
  const flat = permissionItemsForRole(role).flatMap((item) => item.keys);
  return role === "WARDEN" ? [...WARDEN_GRID_KEYS, ...flat] : flat;
}

export function otherRoleLabel(role: StaffRole): string {
  return role === "WARDEN" ? "Accountant" : "Warden";
}

export function defaultPermissions(role: StaffRole): StaffPermissions {
  const flat = Object.fromEntries(
    permissionItemsForRole(role).flatMap((item) => item.keys.map((k) => [k, false])),
  );
  if (role !== "WARDEN") return flat;
  const grid = Object.fromEntries(
    WARDEN_GRID_KEYS.map((k) => [k, !WARDEN_GRID_DEFAULT_FALSE.has(k)]),
  );
  return { ...flat, ...grid };
}

/* ------------------------------------------------------------------ Grouped access editor */

/** "manage" = one all-or-nothing toggle (a key, or several keys that always move together). */
export type AccessVerb = Verb | "manage";
export const ACCESS_VERBS: AccessVerb[] = ["view", "create", "edit", "delete", "manage"];

export interface AccessRow {
  id: string;
  label: string;
  helper?: string;
  icon: LucideIcon;
  /** Each toggle and the keys it sets. Only real, RLS-enforced actions get a toggle. */
  verbs: Partial<Record<AccessVerb, PermissionKey[]>>;
  /** Toggle wording where the default (View / Add / Edit / Delete / Allowed) would mislead. */
  verbLabels?: Partial<Record<AccessVerb, string>>;
}

export interface AccessSection {
  id: string;
  label: string;
  rows: AccessRow[];
}

export const ACCESS_VERB_LABEL: Record<AccessVerb, string> = {
  view: "View",
  create: "Add",
  edit: "Edit",
  delete: "Delete",
  manage: "Allowed",
};

/** A grid row's verbs as one-key toggles (the Warden module grid above). */
function gridRow(id: string, icon: LucideIcon, overrides: Partial<AccessRow> = {}): AccessRow {
  const row = WARDEN_MODULE_GRID.find((r) => r.id === id);
  if (!row) throw new Error(`Unknown permission module ${id}`);
  const verbs: AccessRow["verbs"] = {};
  for (const v of GRID_VERBS) {
    const key = row.verbs[v];
    if (key) verbs[v] = [key];
  }
  return { id, label: row.label, helper: row.helper, icon, verbs, ...overrides };
}

function itemRow(item: PermissionItem, id: string, icon: LucideIcon, label?: string): AccessRow {
  return {
    id,
    label: label ?? item.label,
    helper: item.helper,
    icon,
    verbs: { manage: item.keys },
  };
}

const FINANCE_SECTION: AccessSection = {
  id: "finance",
  label: "Finance",
  rows: [
    {
      id: "fee_plans",
      label: "Fee plans",
      icon: FileText,
      verbs: {
        view: ["fee_plans_view"],
        create: ["fee_plans_create"],
        edit: ["fee_plans_edit"],
        delete: ["fee_plans_delete"],
      },
    },
    {
      id: "invoices",
      label: "Invoices",
      helper: "View also covers receipts and aging reports; Edit covers GST fields and discounts.",
      icon: FileText,
      verbs: {
        view: ["invoices_view"],
        create: ["invoices_create"],
        edit: ["invoices_edit"],
        delete: ["invoices_delete"],
      },
    },
    {
      id: "payments",
      label: "Payments",
      helper: "Record = cash and cheque payments. Online payments are confirmed automatically.",
      icon: FileText,
      verbs: {
        view: ["payments_view"],
        create: ["payments_create"],
        edit: ["payments_edit"],
        delete: ["payments_delete"],
      },
      verbLabels: { create: "Record" },
    },
    {
      id: "refunds",
      label: "Refunds",
      helper: "Raise and process refunds (large ones still need a second approver).",
      icon: FileText,
      verbs: { manage: ["refunds"] },
    },
  ],
};

/**
 * What the Add / Edit staff form shows, grouped by area. Every key of editableKeysForRole() appears
 * exactly once, so the grouped editor saves exactly what the old flat list did.
 */
export function accessSectionsForRole(role: StaffRole): AccessSection[] {
  if (role === "WARDEN") {
    return [
      {
        id: "residents",
        label: "Residents & rooms",
        rows: [
          gridRow("students", Users),
          gridRow("allocations", BedDouble, {
            helper: "Allocations are closed by changing their status, never deleted.",
          }),
          gridRow("rooms_beds", BedDouble, { label: "Rooms & beds" }),
        ],
      },
      {
        id: "operations",
        label: "Daily operations",
        rows: [
          gridRow("attendance", CalendarCheck),
          {
            id: "complaints",
            label: "Complaints",
            helper: "Students raise complaints; staff view and work on them.",
            icon: ShieldCheck,
            verbs: { manage: ["complaints"] },
            verbLabels: { manage: "View & update" },
          },
          gridRow("gate_passes", DoorOpen, { label: "Gate passes" }),
          gridRow("visitors", Users),
          {
            id: "notices",
            label: "Notices",
            icon: Megaphone,
            verbs: { manage: ["notices"] },
            verbLabels: { manage: "View & send" },
          },
          itemRow(MESS_MENU_PERMISSION_ITEM, "mess_menus", Bell, "Mess menu"),
        ],
      },
      FINANCE_SECTION,
      {
        id: "reports",
        label: "Reports",
        rows: [
          {
            id: "reports",
            label: "Reports",
            helper: "Shows the Reports section in their menu.",
            icon: FileText,
            verbs: { view: ["reports_view"] },
          },
        ],
      },
    ];
  }
  const op = (id: string) => {
    const item = OPERATIONAL_PERMISSION_ITEMS.find((i) => i.keys[0]?.startsWith(id));
    if (!item) throw new Error(`Unknown permission item ${id}`);
    return item;
  };
  return [
    {
      id: "operations",
      label: "Warden features (optional)",
      rows: [
        itemRow(op("attendance"), "attendance", CalendarCheck, "Attendance"),
        itemRow(op("complaints"), "complaints", ShieldCheck, "Complaints"),
        itemRow(op("gate_passes"), "gate_passes", DoorOpen, "Gate passes"),
        itemRow(op("gate_events"), "gate_events", DoorOpen, "Gate events"),
        itemRow(op("visitors"), "visitors", Users, "Visitors"),
        itemRow(op("notices"), "notices", Megaphone, "Notices"),
        itemRow(MESS_MENU_PERMISSION_ITEM, "mess_menus", Bell, "Mess menu"),
        itemRow(op("feedback"), "feedback", Megaphone, "Feedback"),
      ],
    },
    {
      id: "students",
      label: "Students",
      rows: [
        {
          id: "students",
          label: "Student records",
          helper: "Accountants can always view students; these add changes on top.",
          icon: Users,
          verbs: {
            create: ["students_create"],
            edit: ["students_edit"],
            delete: ["students_delete"],
          },
        },
      ],
    },
  ];
}

/** Every distinct key a set of sections controls. */
export function accessKeys(sections: AccessSection[]): PermissionKey[] {
  return Array.from(
    new Set(sections.flatMap((s) => s.rows.flatMap((r) => Object.values(r.verbs).flat()))),
  );
}

/* ------------------------------------------------------------------ Feature Access summary */

export interface PermCategory {
  id: string;
  label: string;
  icon: LucideIcon;
  entries: { label: string; granted: boolean }[];
}

/**
 * The read-only Feature Access summary, grouped like the reference UI. A Warden's missing key is
 * not "disabled": it resolves to the same default RLS applies. Accountant rows show explicit
 * grants only.
 */
export function buildPermissionCategories(row: StaffRow): PermCategory[] {
  const p = row.permissions ?? {};
  const isWarden = row.role === "WARDEN";
  const has = (key: PermissionKey) => (isWarden ? resolveWardenPermission(p, key) : !!p[key]);
  const anyHas = (keys: PermissionKey[]) => keys.some((k) => p[k] !== undefined);
  const show = (keys: PermissionKey[]) => isWarden || anyHas(keys);
  const cats: PermCategory[] = [];

  if (show(["notices"])) {
    cats.push({
      id: "notices",
      label: "Notices",
      icon: Megaphone,
      entries: [{ label: "View & publish notices", granted: has("notices") }],
    });
  }
  if (show(["complaints", "reports_view"])) {
    cats.push({
      id: "complaints",
      label: "Complaints & reports",
      icon: Bell,
      entries: [
        { label: "View & work on complaints", granted: has("complaints") },
        { label: "View reports", granted: has("reports_view") },
      ],
    });
  }
  // Finance is listed for every Warden and Accountant (default-deny keys read Disabled).
  cats.push({
    id: "finance",
    label: "Finance",
    icon: FileText,
    entries: [
      { label: "View fee plans", granted: has("fee_plans_view") },
      { label: "Create fee plans", granted: has("fee_plans_create") },
      { label: "Edit fee plans", granted: has("fee_plans_edit") },
      { label: "Delete fee plans", granted: has("fee_plans_delete") },
      { label: "View invoices", granted: has("invoices_view") },
      { label: "Create invoices", granted: has("invoices_create") },
      { label: "Edit invoices", granted: has("invoices_edit") },
      { label: "Delete invoices", granted: has("invoices_delete") },
      { label: "View payments", granted: has("payments_view") },
      { label: "Record cash/cheque payments", granted: has("payments_create") },
      { label: "Edit payments", granted: has("payments_edit") },
      { label: "Delete payments", granted: has("payments_delete") },
      { label: "Refunds", granted: has("refunds") },
    ],
  });
  if (show(["attendance_view", "attendance_create", "attendance_edit", "attendance_delete"])) {
    cats.push({
      id: "attendance",
      label: "Attendance",
      icon: CalendarCheck,
      entries: [
        { label: "View attendance", granted: has("attendance_view") },
        {
          label: "Mark & edit attendance",
          granted: has("attendance_create") || has("attendance_edit"),
        },
      ],
    });
  }
  if (show(["students_view", "students_create", "students_edit", "students_delete"])) {
    cats.push({
      id: "students",
      label: "Students",
      icon: Users,
      entries: [
        { label: "View students", granted: has("students_view") },
        { label: "Add & edit students", granted: has("students_edit") || has("students_create") },
        { label: "Delete students", granted: has("students_delete") },
      ],
    });
  }
  if (show(["visitors_view", "visitors_create", "visitors_edit", "visitors_delete"])) {
    cats.push({
      id: "visitors",
      label: "Visitors",
      icon: ShieldCheck,
      entries: [
        { label: "View visitors", granted: has("visitors_view") },
        { label: "Log & edit visitors", granted: has("visitors_create") || has("visitors_edit") },
      ],
    });
  }
  if (show(["gate_passes_view", "gate_passes_create", "gate_passes_edit", "gate_passes_delete"])) {
    cats.push({
      id: "gate_passes",
      label: "Gate passes",
      icon: DoorOpen,
      entries: [
        { label: "View gate passes", granted: has("gate_passes_view") },
        {
          label: "Issue & edit gate passes",
          granted: has("gate_passes_create") || has("gate_passes_edit"),
        },
      ],
    });
  }
  if (show(["rooms_beds_view", "rooms_beds_edit", "rooms_beds_create", "rooms_beds_delete"])) {
    cats.push({
      id: "rooms",
      label: "Rooms & beds",
      icon: BedDouble,
      entries: [
        { label: "View rooms & beds", granted: has("rooms_beds_view") },
        { label: "Edit rooms & beds", granted: has("rooms_beds_edit") },
      ],
    });
  }
  return cats;
}

/**
 * "Role defaults" or "Customised · n settings" for the table's Permissions column: the number of
 * permissions set explicitly for this person (the same "Customize Permissions" on/off test the
 * database uses — a non-empty permissions bag).
 */
export function permissionSummary(row: StaffRow): { customised: boolean; label: string } {
  if (!isStaffRole(row.role)) return { customised: false, label: "—" };
  const explicit = Object.values(row.permissions ?? {}).filter(
    (v) => typeof v === "boolean",
  ).length;
  return explicit === 0
    ? { customised: false, label: "Role defaults" }
    : { customised: true, label: `Customised · ${explicit} setting${explicit === 1 ? "" : "s"}` };
}
