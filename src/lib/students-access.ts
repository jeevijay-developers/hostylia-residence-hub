import { linkOptions } from "@tanstack/react-router";

/**
 * Which app section the shared Students workspace (src/components/hostel/students/*)
 * is rendered in. It decides where links go (Admin / Warden / Accountant routes) and
 * which actions are offered. UI gating only: every action's server function / RPC
 * re-checks the caller's permissions, and RLS is the real boundary.
 */
export type StudentsArea = "admin" | "warden" | "accountant";

/** What the signed-in staff member may do in the Students workspace. */
export interface StudentsPermissions {
  /** Add student. fn_admit_student: HOSTEL_ADMIN or can_create_students (students_create). */
  canCreate: boolean;
  /** Bulk import: each row goes through fn_admit_student, so students_create. */
  canImport: boolean;
  /** Edit details + guardian. updateStudentDetails: HOSTEL_ADMIN or can_edit_students (students_edit). */
  canEdit: boolean;
  /** Verify / reject / restore. fn_set_student_review_status: HOSTEL_ADMIN or can_edit_students. */
  canChangeStatus: boolean;
  /** Archive + permanent delete. fn_archive_student / fn_permanently_delete_student: HOSTEL_ADMIN only. */
  canArchive: boolean;
  /** "Assign bed" on the allocation board (page needs allocations_view; createAllocation needs allocations_create). */
  canAllocate: boolean;
  /** "Change bed" on the allocation board (swap_allocation_bed needs allocations_edit). */
  canChangeBed: boolean;
  /** Hold a bed inside Add student: allocations_create, plus fee_plans_view to pick the fee plan (fee_plans RLS). */
  canAssignBedOnAdmit: boolean;
  /** Record notice / start move-out. fn_staff_give_notice + complete_move_out: allocations_edit. */
  canMoveOut: boolean;
  /** Record an offline payment. record_manual_payment: payments_create (and invoices_view to see what is owed). */
  canRecordPayment: boolean;
  /** One-off charge / opening dues. fn_add_student_charge: can_create_invoices (invoices_create). */
  canAddCharge: boolean;
  /** Dues column / open invoices. invoices RLS: can_view_invoices (invoices_view). */
  canViewDues: boolean;
  /** Approve / reject KYC documents. fn_decide_kyc_document: HOSTEL_ADMIN or warden_can_write_scope. */
  canReviewKyc: boolean;
  /**
   * Show the pending KYC queue at all. documents SELECT: "documents admin all" (HOSTEL_ADMIN) and
   * "documents warden read" (warden_can_read_property); an Accountant can read only RECEIPT documents.
   */
  canViewKyc: boolean;
  /**
   * Link to the student's profile page in this area. Admin and Warden: always. Accountant: never
   * under PRM1 (accountantCanOpenStudentProfile), the same check the /accountant/students/$id
   * route makes, so the list never links to a page that refuses them.
   */
  canOpenDetail: boolean;
}

/** Hostel Admin: every Students action (each still re-checked server-side). */
export const ADMIN_STUDENTS_PERMISSIONS: StudentsPermissions = {
  canCreate: true,
  canImport: true,
  canEdit: true,
  canChangeStatus: true,
  canArchive: true,
  canAllocate: true,
  canChangeBed: true,
  canAssignBedOnAdmit: true,
  canMoveOut: true,
  canRecordPayment: true,
  canAddCharge: true,
  canViewDues: true,
  canReviewKyc: true,
  canViewKyc: true,
  canOpenDetail: true,
};

/**
 * A Warden's Students permissions from their effective permission keys
 * (`useWardenPermissions().can`, which mirrors the SQL checkers — see
 * warden-permissions.ts). Archive / permanent delete stay Hostel-Admin-only.
 *
 * Staff permission catalog (PRM1, src/schemas/staff-permissions.ts): a Warden holds operational
 * keys plus, optionally, Cash collection (owner decision 2026-12-09; both off by default): "View
 * dues" (invoices_view) drives the Dues column, and "Collect" (payments_create, which requires View
 * dues) adds Record payment. Every other finance key is refused by the database, so one-off charges
 * (invoices_create) and holding a bed on admit (fee_plans_view to pick the fee plan) stay off.
 */
export function wardenStudentsPermissions(can: (key: string) => boolean): StudentsPermissions {
  const canViewAllocationsPage = can("allocations_view");
  return {
    canCreate: can("students_create"),
    canImport: can("students_create"),
    canEdit: can("students_edit"),
    canChangeStatus: can("students_edit"),
    canArchive: false,
    canAllocate: canViewAllocationsPage && can("allocations_create"),
    canChangeBed: canViewAllocationsPage && can("allocations_edit"),
    canAssignBedOnAdmit: false,
    canMoveOut: can("allocations_edit"),
    // Cash collection: record_manual_payment re-checks can_create_payments on the property.
    canRecordPayment: can("payments_create") && can("invoices_view"),
    canAddCharge: false,
    canViewDues: can("invoices_view"),
    // Not a permission key: any Warden assigned to the property (warden_can_write_scope).
    canReviewKyc: true,
    canViewKyc: true,
    canOpenDetail: true,
  };
}

/**
 * Whether an Accountant may open /accountant/students/$id. That page shows full student records,
 * which need a students_* key, and under the staff permission catalog (PRM1) an Accountant can never
 * hold one (finance keys and Reports only; the database rejects storing anything else), so this is
 * always false and every link to it in an Accountant area (students list, attendance roster,
 * complaints) stays plain text. An Accountant looks students up read-only through the finance
 * directory instead (fn_student_finance_*: name, admission ID, stay, dues). The `can` parameter is
 * kept so callers keep one shape with the other access helpers.
 */
export function accountantCanOpenStudentProfile(_can: (key: string) => boolean): boolean {
  return false;
}

/**
 * An Accountant's Students permissions from their effective permission keys
 * (`useAccountantPermissions().can`). Under the staff permission catalog (PRM1,
 * src/schemas/staff-permissions.ts) an Accountant holds finance keys and Reports only: an explicit
 * value wins, an absent key is the Accountant default, and no students_* or other operational key
 * can be held at all (the database rejects storing one and its checks ignore one). Viewing needs no
 * key: the workspace reads the finance directory (S3 / B25: name, admission ID, stay and dues for
 * their own property, no contact details or guardians).
 *
 * - Add / import / edit / change status: never — student records belong to the Hostel Admin and
 *   the Warden.
 * - Archive / permanent delete: HOSTEL_ADMIN only.
 * - Beds and move-out: no Accountant allocation board or move-out route exists.
 * - Finance: dues, Record payment and one-off charges follow the finance keys (on by default).
 * - KYC: fn_decide_kyc_document admits only HOSTEL_ADMIN / an assigned Warden, and an Accountant
 *   can't read student KYC documents, so the queue is hidden.
 * - Profile links: never (accountantCanOpenStudentProfile).
 */
export function accountantStudentsPermissions(can: (key: string) => boolean): StudentsPermissions {
  return {
    canCreate: false,
    canImport: false,
    canEdit: false,
    canChangeStatus: false,
    canArchive: false,
    canAllocate: false,
    canChangeBed: false,
    canAssignBedOnAdmit: false,
    canMoveOut: false,
    canRecordPayment: can("payments_create") && can("invoices_view"),
    canAddCharge: can("invoices_create"),
    canViewDues: can("invoices_view"),
    canReviewKyc: false,
    canViewKyc: false,
    canOpenDetail: false,
  };
}

/** The student's profile page in this area. */
export function studentDetailLink(area: StudentsArea, id: string) {
  if (area === "admin") return linkOptions({ to: "/admin/students/$id", params: { id } });
  if (area === "accountant") {
    return linkOptions({ to: "/accountant/students/$id", params: { id } });
  }
  return linkOptions({ to: "/warden/students/$id", params: { id } });
}

/** The move-out wizard for this student in this area; null where there is none (Accountant). */
export function studentMoveOutLink(area: StudentsArea, id: string) {
  if (area === "admin") {
    return linkOptions({ to: "/admin/students/$id/move-out", params: { id } });
  }
  if (area === "warden") return linkOptions({ to: "/warden/move-out/$id", params: { id } });
  return null;
}

/** The allocation board with this student preselected; null where there is none (Accountant). */
export function studentAllocationsLink(area: StudentsArea, studentId: string) {
  if (area === "admin") {
    return linkOptions({ to: "/admin/allocations", search: { student: studentId } });
  }
  if (area === "warden") {
    return linkOptions({ to: "/warden/allocations", search: { student: studentId } });
  }
  return null;
}
