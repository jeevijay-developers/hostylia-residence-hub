import { z } from "zod";

/**
 * The staff permission catalog (decision PRM1) — the one source of truth for what a Warden or an
 * Accountant can be allowed to do, read by the Add / Edit staff dialog, the Staff list's Permissions
 * column and row expansion, the server functions' validation, and every Warden / Accountant UI gate.
 *
 * It mirrors the database exactly: `private.staff_permission_catalog()` in
 * supabase/migrations/20261209090100_staff_permission_catalog.sql (same roles, keys and defaults), and
 * mobile src/features/permissions/staff-catalog.ts ports it. Change all three together.
 *
 * Rules (the same in RLS, here and on mobile):
 *  - Hostel Admin always has everything and is never customised.
 *  - A Warden / Accountant holds only keys in their own role's catalog; any other key is never
 *    honoured, and the database rejects storing it.
 *  - `{}` = "Customize permissions" off = exactly the role defaults. Otherwise the stored bag has every
 *    catalog key of the role (explicit true / false); an absent key falls back to the role default.
 *  - Read-only student identity for finance work (name, admission number, stay, dues) is implicit for an
 *    Accountant (fn_student_finance_* RPCs), not a permission key.
 *  - Accountant = finance only. Warden = operations, plus an optional Finance section (owner request
 *    2026-12-12, replacing the old two-key Cash collection toggle of 2026-12-09), every key off by
 *    default: fee templates (`fee_plans_view/create/edit`), invoices (`invoices_view/create/edit`),
 *    payments (`payments_view`, `payments_create` = record) and refund requests (`refunds`). A write
 *    key requires its View key and `refunds` requires `payments_view` (`requires` below; the database
 *    rejects a bag that breaks it with hint STAFF_PERMISSION_REQUIRES_KEY). Finance keys are checked per
 *    property, never per block, so they cover the whole property for a block-scoped Warden (the module
 *    descriptions and the staff dialog say so). Deletes and `payments_edit` joined the section on
 *    2026-12-12 (owner request, same View-key dependency). Refund APPROVAL is never a Warden permission
 *    (maker-checker: the person who raises a refund never approves it); the `refunds` toggle is
 *    "Allowed" = raise a request.
 */

export const STAFF_ROLES = ["WARDEN", "ACCOUNTANT"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const staffRoleSchema = z.enum(STAFF_ROLES);

export function isStaffRole(value: string): value is StaffRole {
  return value === "WARDEN" || value === "ACCOUNTANT";
}

/** Every key either staff role can hold (`reports_view` belongs to both). */
export const STAFF_PERMISSION_KEYS = [
  "students_view",
  "students_create",
  "students_edit",
  "students_delete",
  "allocations_view",
  "allocations_create",
  "allocations_edit",
  "rooms_beds_view",
  "rooms_beds_create",
  "rooms_beds_edit",
  "rooms_beds_delete",
  "attendance_view",
  "attendance_create",
  "attendance_edit",
  "attendance_delete",
  "complaints",
  "gate_passes_view",
  "gate_passes_create",
  "gate_passes_edit",
  "gate_passes_delete",
  "gate_events",
  "visitors_view",
  "visitors_create",
  "visitors_edit",
  "visitors_delete",
  "notices",
  "mess_menus",
  "feedback",
  "refund_verification",
  "fee_plans_view",
  "fee_plans_create",
  "fee_plans_edit",
  "fee_plans_delete",
  "invoices_view",
  "invoices_create",
  "invoices_edit",
  "invoices_delete",
  "payments_view",
  "payments_create",
  "payments_edit",
  "payments_delete",
  "refunds",
  "reports_view",
] as const;

export type StaffPermissionKey = (typeof STAFF_PERMISSION_KEYS)[number];
export const staffPermissionKeySchema = z.enum(STAFF_PERMISSION_KEYS);

/** Toggle kind: one verb of a module, or "manage" = one all-or-nothing switch. */
export type StaffPermissionVerb = "view" | "create" | "edit" | "delete" | "manage";
export const STAFF_PERMISSION_VERBS: readonly StaffPermissionVerb[] = [
  "view",
  "create",
  "edit",
  "delete",
  "manage",
];

export interface StaffPermissionDef {
  key: StaffPermissionKey;
  verb: StaffPermissionVerb;
  /** Short toggle text ("View", "Add", "Record", "Allowed", …). */
  action: string;
  /** Full sentence for summaries ("Add students"). */
  label: string;
  /** The role default — what the person has while "Customize permissions" is off. */
  defaultAllowed: boolean;
  /**
   * A key of the same role that must also be allowed whenever this one is (Warden "Collect" needs
   * "View dues"). Kept in the same module as a "view" verb, so the editor's View coupling enforces it.
   */
  requires?: StaffPermissionKey;
}

export interface StaffPermissionModule {
  id: string;
  label: string;
  description?: string;
  permissions: readonly StaffPermissionDef[];
}

export interface StaffPermissionSection {
  id: string;
  label: string;
  modules: readonly StaffPermissionModule[];
}

export type StaffPermissionBag = Partial<Record<StaffPermissionKey, boolean>>;

const ACTION: Record<StaffPermissionVerb, string> = {
  view: "View",
  create: "Add",
  edit: "Edit",
  delete: "Delete",
  manage: "Allowed",
};

function perm(
  key: StaffPermissionKey,
  verb: StaffPermissionVerb,
  label: string,
  defaultAllowed: boolean,
  action: string = ACTION[verb],
  requires?: StaffPermissionKey,
): StaffPermissionDef {
  return requires
    ? { key, verb, action, label, defaultAllowed, requires }
    : { key, verb, action, label, defaultAllowed };
}

export const STAFF_PERMISSION_CATALOG: Record<StaffRole, readonly StaffPermissionSection[]> = {
  WARDEN: [
    {
      id: "residents",
      label: "Residents & rooms",
      modules: [
        {
          id: "students",
          label: "Students",
          permissions: [
            perm("students_view", "view", "View students", true),
            perm("students_create", "create", "Add students", true),
            perm("students_edit", "edit", "Edit students", true),
            perm("students_delete", "delete", "Delete students", false),
          ],
        },
        {
          id: "allocations",
          label: "Allocations",
          description:
            "Allocations are closed by changing their status, never deleted. View (on by default) is the read-only room and bed shown on student profiles; the Allocations page appears in their menu only with Allocate beds.",
          permissions: [
            perm("allocations_view", "view", "View allocations (read-only lookup)", true),
            perm("allocations_create", "create", "Allocate beds", false),
            perm("allocations_edit", "edit", "Change allocations", false),
          ],
        },
        {
          id: "rooms_beds",
          label: "Rooms & beds",
          description:
            "Also covers blocks and floors. View (on by default) is the read-only room and bed lookup; the Rooms & beds board (Vacancy in the mobile app) opens only once you customise their permissions with View on.",
          permissions: [
            perm("rooms_beds_view", "view", "View rooms & beds (read-only lookup)", true),
            perm("rooms_beds_create", "create", "Add rooms & beds", false),
            perm("rooms_beds_edit", "edit", "Edit rooms & beds", false),
            perm("rooms_beds_delete", "delete", "Delete rooms & beds", false),
          ],
        },
      ],
    },
    {
      id: "operations",
      label: "Daily operations",
      modules: [
        {
          id: "attendance",
          label: "Attendance",
          permissions: [
            perm("attendance_view", "view", "View attendance", true),
            perm("attendance_create", "create", "Mark attendance", true, "Mark"),
            perm("attendance_edit", "edit", "Correct attendance", true),
            perm("attendance_delete", "delete", "Delete attendance", true),
          ],
        },
        {
          id: "complaints",
          label: "Complaints",
          description: "Students raise complaints; staff view them, assign and update the status.",
          permissions: [
            perm("complaints", "manage", "View & work on complaints", true, "View & update"),
          ],
        },
        {
          id: "gate_passes",
          label: "Gate passes",
          permissions: [
            perm("gate_passes_view", "view", "View gate passes", true),
            perm("gate_passes_create", "create", "Issue gate passes", true, "Issue"),
            perm("gate_passes_edit", "edit", "Approve & update gate passes", true),
            perm("gate_passes_delete", "delete", "Delete gate passes", true),
          ],
        },
        {
          id: "gate_events",
          label: "Gate log",
          description: "Record students going out and coming back at the gate.",
          permissions: [perm("gate_events", "manage", "Record gate entries & exits", true)],
        },
        {
          id: "visitors",
          label: "Visitors",
          permissions: [
            perm("visitors_view", "view", "View visitors", true),
            perm("visitors_create", "create", "Log visitors", true, "Log"),
            perm("visitors_edit", "edit", "Edit visitors", true),
            perm("visitors_delete", "delete", "Delete visitors", true),
          ],
        },
        {
          id: "notices",
          label: "Notices",
          permissions: [perm("notices", "manage", "Publish notices", false, "View & send")],
        },
        {
          id: "mess_menus",
          label: "Mess menu",
          description: "Also covers menu items and headcount.",
          permissions: [perm("mess_menus", "manage", "Manage the mess menu", false)],
        },
        {
          id: "feedback",
          label: "Feedback surveys",
          description: "Create surveys for residents and read the responses.",
          permissions: [perm("feedback", "manage", "Run feedback surveys", false)],
        },
      ],
    },
    {
      id: "move_out",
      label: "Move-out",
      modules: [
        {
          id: "refund_verification",
          label: "Refund clearance",
          description:
            "Confirm room, key and damage clearance before a deposit refund goes to you for approval.",
          permissions: [
            perm("refund_verification", "manage", "Confirm refund clearance", false, "Verify"),
          ],
        },
      ],
    },
    {
      id: "finance",
      label: "Finance",
      modules: [
        {
          id: "fee_plans",
          label: "Fee templates",
          description:
            "Off by default. View opens the Fee templates page; Add / Edit / Delete change rent, mess and deposit templates.",
          permissions: [
            perm("fee_plans_view", "view", "View fee templates", false),
            perm(
              "fee_plans_create",
              "create",
              "Add fee templates",
              false,
              undefined,
              "fee_plans_view",
            ),
            perm(
              "fee_plans_edit",
              "edit",
              "Edit fee templates",
              false,
              undefined,
              "fee_plans_view",
            ),
            perm(
              "fee_plans_delete",
              "delete",
              "Delete fee templates",
              false,
              undefined,
              "fee_plans_view",
            ),
          ],
        },
        {
          id: "invoices",
          label: "Invoices",
          description:
            "Off by default. View shows dues and unpaid invoices for the whole property, even for a Warden assigned to one block; Raise / Edit create and change invoices; Delete also allows voiding one (it needs Edit in the app).",
          permissions: [
            perm("invoices_view", "view", "View dues & invoices", false),
            perm("invoices_create", "create", "Raise invoices", false, "Raise", "invoices_view"),
            perm("invoices_edit", "edit", "Edit invoices", false, undefined, "invoices_view"),
            perm("invoices_delete", "delete", "Delete invoices", false, undefined, "invoices_view"),
          ],
        },
        {
          id: "payments",
          label: "Payments",
          description:
            "Off by default. Record = take cash, cheque, UPI or bank-transfer payments against a student's unpaid invoices (needs View dues); the receipt goes to the student and guardians automatically. View opens payment history, the deposit ledger and Revenue & collections; Edit / Delete change or remove recorded payments (database permission; the app has no screen for it yet).",
          permissions: [
            perm("payments_view", "view", "View payments & collections", false),
            perm(
              "payments_create",
              "create",
              "Record cash, cheque & UPI payments",
              false,
              "Record",
              "invoices_view",
            ),
            perm("payments_edit", "edit", "Edit payments", false, undefined, "payments_view"),
            perm("payments_delete", "delete", "Delete payments", false, undefined, "payments_view"),
          ],
        },
        {
          id: "refunds",
          label: "Refunds",
          description:
            "Off by default. Lets this Warden raise a refund request against a payment (needs View payments). Approval and payout stay with the Hostel Admin: the person who raises a refund never approves it.",
          permissions: [
            perm("refunds", "manage", "Raise refund requests", false, undefined, "payments_view"),
          ],
        },
      ],
    },
    {
      id: "reports",
      label: "Reports",
      modules: [
        {
          id: "reports",
          label: "Reports",
          description: "Shows the Reports section in their menu.",
          permissions: [perm("reports_view", "view", "View reports", false)],
        },
      ],
    },
  ],
  ACCOUNTANT: [
    {
      id: "finance",
      label: "Finance",
      modules: [
        {
          id: "fee_plans",
          label: "Fee plans",
          permissions: [
            perm("fee_plans_view", "view", "View fee plans", true),
            perm("fee_plans_create", "create", "Add fee plans", true),
            perm("fee_plans_edit", "edit", "Edit fee plans", true),
            perm("fee_plans_delete", "delete", "Delete fee plans", false),
          ],
        },
        {
          id: "invoices",
          label: "Invoices",
          description:
            "View also covers receipts and aging reports; Edit covers GST fields and discounts.",
          permissions: [
            perm("invoices_view", "view", "View invoices", true),
            perm("invoices_create", "create", "Raise invoices", true, "Raise"),
            perm("invoices_edit", "edit", "Edit invoices", true),
            perm("invoices_delete", "delete", "Delete invoices", false),
          ],
        },
        {
          id: "payments",
          label: "Payments & deposits",
          description:
            "View also covers the deposit ledger. Record = cash and cheque; online payments are confirmed automatically.",
          permissions: [
            perm("payments_view", "view", "View payments & deposits", true),
            perm("payments_create", "create", "Record cash & cheque payments", true, "Record"),
            perm("payments_edit", "edit", "Edit payments", false),
            perm("payments_delete", "delete", "Delete payments", false),
          ],
        },
        {
          id: "refunds",
          label: "Refunds",
          description: "Raise and pay out refunds. Large refunds still need your approval.",
          permissions: [perm("refunds", "manage", "Raise & process refunds", true)],
        },
      ],
    },
    {
      id: "reports",
      label: "Reports",
      modules: [
        {
          id: "reports",
          label: "Reports",
          description: "Collections and dues reports in their menu, with exports.",
          permissions: [perm("reports_view", "view", "View reports", false)],
        },
      ],
    },
  ],
};

/** One line under the editor: what an Accountant can always see without a permission key. */
export const ACCOUNTANT_IMPLICIT_ACCESS =
  "Accountants can always look up students' names, rooms and dues for billing — read-only, no contact details.";

/* ---------------------------------------------------------------- derived lookups */

const DEFS_BY_ROLE: Record<StaffRole, ReadonlyMap<StaffPermissionKey, StaffPermissionDef>> = {
  WARDEN: indexDefs("WARDEN"),
  ACCOUNTANT: indexDefs("ACCOUNTANT"),
};

function indexDefs(role: StaffRole): ReadonlyMap<StaffPermissionKey, StaffPermissionDef> {
  const map = new Map<StaffPermissionKey, StaffPermissionDef>();
  for (const section of STAFF_PERMISSION_CATALOG[role]) {
    for (const mod of section.modules) for (const def of mod.permissions) map.set(def.key, def);
  }
  return map;
}

/** The keys a role's editor shows, in display order. */
export function staffPermissionKeys(role: StaffRole): StaffPermissionKey[] {
  return Array.from(DEFS_BY_ROLE[role].keys());
}

export function staffPermissionDef(role: StaffRole, key: string): StaffPermissionDef | undefined {
  const parsed = staffPermissionKeySchema.safeParse(key);
  return parsed.success ? DEFS_BY_ROLE[role].get(parsed.data) : undefined;
}

export function isRoleStaffPermission(role: StaffRole, key: string): key is StaffPermissionKey {
  return staffPermissionDef(role, key) !== undefined;
}

/** The role defaults as a complete bag (what "Customize permissions" off means). */
export function staffRoleDefaults(role: StaffRole): Record<StaffPermissionKey, boolean> {
  const out = {} as Record<StaffPermissionKey, boolean>;
  for (const def of DEFS_BY_ROLE[role].values()) out[def.key] = def.defaultAllowed;
  return out;
}

function explicitValue(bag: unknown, key: string): boolean | undefined {
  if (!bag || typeof bag !== "object" || Array.isArray(bag)) return undefined;
  const value: unknown = (bag as Record<string, unknown>)[key];
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Effective value of `key` for a Warden / Accountant with this stored bag — the same answer as
 * private.staff_permission_allowed(): explicit boolean wins, absent = role default, a key outside the
 * role's catalog is false.
 */
export function resolveStaffPermission(role: StaffRole, bag: unknown, key: string): boolean {
  const def = staffPermissionDef(role, key);
  if (!def) return false;
  return explicitValue(bag, def.key) ?? def.defaultAllowed;
}

/** Every catalog key of the role with its effective value. */
export function effectiveStaffPermissions(
  role: StaffRole,
  bag: unknown,
): Record<StaffPermissionKey, boolean> {
  const out = staffRoleDefaults(role);
  for (const key of staffPermissionKeys(role)) {
    const value = explicitValue(bag, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** True when the effective permissions differ from the role defaults. */
export function isStaffPermissionsCustomized(role: StaffRole, bag: unknown): boolean {
  const effective = effectiveStaffPermissions(role, bag);
  const defaults = staffRoleDefaults(role);
  return staffPermissionKeys(role).some((k) => effective[k] !== defaults[k]);
}

/** "N of M" for the role: allowed keys among exactly the keys the role's editor shows. */
export function countStaffPermissions(
  role: StaffRole,
  bag: unknown,
): { allowed: number; total: number } {
  const effective = effectiveStaffPermissions(role, bag);
  const keys = staffPermissionKeys(role);
  return { allowed: keys.filter((k) => effective[k]).length, total: keys.length };
}

/** Keys in `bag` that the role can never hold. */
export function foreignStaffPermissionKeys(
  role: StaffRole,
  bag: Record<string, unknown>,
): string[] {
  return Object.keys(bag).filter((k) => !isRoleStaffPermission(role, k));
}

/**
 * True when two stored bags give the same effective access for the role and neither holds a key the
 * role can never have (so stripping such a key counts as a change).
 */
export function sameStaffPermissions(role: StaffRole, a: unknown, b: unknown): boolean {
  const hasForeign = (bag: unknown) =>
    !!bag &&
    typeof bag === "object" &&
    !Array.isArray(bag) &&
    foreignStaffPermissionKeys(role, bag as Record<string, unknown>).length > 0;
  if (hasForeign(a) || hasForeign(b)) return false;
  const ea = effectiveStaffPermissions(role, a);
  const eb = effectiveStaffPermissions(role, b);
  return staffPermissionKeys(role).every((k) => ea[k] === eb[k]);
}

export class StaffPermissionDependencyError extends Error {
  constructor(role: StaffRole, def: StaffPermissionDef, required: StaffPermissionDef) {
    const roleLabel = role === "WARDEN" ? "Warden" : "Accountant";
    super(
      `"${def.action}" needs "${required.action}" for a ${roleLabel}. Turn on "${required.action}" too, or turn "${def.action}" off.`,
    );
    this.name = "StaffPermissionDependencyError";
  }
}

/** Keys allowed in the effective bag whose required key is not allowed (the DB dependency rule). */
export function staffPermissionDependencyViolations(
  role: StaffRole,
  bag: unknown,
): { def: StaffPermissionDef; required: StaffPermissionDef }[] {
  const effective = effectiveStaffPermissions(role, bag);
  const out: { def: StaffPermissionDef; required: StaffPermissionDef }[] = [];
  for (const def of DEFS_BY_ROLE[role].values()) {
    if (!def.requires || !effective[def.key] || effective[def.requires]) continue;
    const required = DEFS_BY_ROLE[role].get(def.requires);
    if (required) out.push({ def, required });
  }
  return out;
}

export class StaffPermissionScopeError extends Error {
  constructor(role: StaffRole, keys: string[]) {
    const roleLabel = role === "WARDEN" ? "Warden" : "Accountant";
    super(
      `${keys.length === 1 ? "This permission does" : "These permissions do"} not apply to the ${roleLabel} role: ${keys.join(", ")}.`,
    );
    this.name = "StaffPermissionScopeError";
  }
}

/**
 * The bag to store — the same normalisation the database trigger applies: rejects keys outside the
 * role's catalog (StaffPermissionScopeError), then a key allowed without the key it `requires`
 * (StaffPermissionDependencyError — checked on the effective bag, so an absent required key counts as
 * its default), returns `{}` when the result equals the role defaults, otherwise every catalog key of
 * the role with an explicit value.
 */
export function normalizeStaffPermissions(
  role: StaffRole,
  bag: StaffPermissionBag,
): StaffPermissionBag {
  const foreign = foreignStaffPermissionKeys(role, bag);
  if (foreign.length > 0) throw new StaffPermissionScopeError(role, foreign);
  const [violation] = staffPermissionDependencyViolations(role, bag);
  if (violation) {
    throw new StaffPermissionDependencyError(role, violation.def, violation.required);
  }
  if (!isStaffPermissionsCustomized(role, bag)) return {};
  return effectiveStaffPermissions(role, bag);
}

/* ---------------------------------------------------------------- Zod */

/**
 * A permission bag on the wire: catalog keys only (any other key fails validation), boolean values.
 * Which keys a given role may hold is checked with `normalizeStaffPermissions` (invite: in the request
 * schema; update: once the row's role is read) and again by the database trigger.
 */
export const staffPermissionsSchema = z.record(staffPermissionKeySchema, z.boolean());
