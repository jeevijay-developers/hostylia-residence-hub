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
   * Link to the student's profile page in this area. Admin and Warden: always. Accountant: only
   * with a student key (accountantCanOpenStudentProfile), the same check the
   * /accountant/students/$id route makes, so the list never links to a page that refuses them.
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
    canAssignBedOnAdmit: can("allocations_create") && can("fee_plans_view"),
    canMoveOut: can("allocations_edit"),
    canRecordPayment: can("payments_create") && can("invoices_view"),
    canAddCharge: can("invoices_create"),
    canViewDues: can("invoices_view"),
    // Not a permission key: any Warden assigned to the property (warden_can_write_scope).
    canReviewKyc: true,
    canViewKyc: true,
    canOpenDetail: true,
  };
}

/**
 * Whether an Accountant may open /accountant/students/$id: that route admits only an Accountant
 * granted a student key (students_create / students_edit / students_delete). Every link to it in an
 * Accountant area (students list, move-out notices, attendance roster, complaints) uses this.
 */
export function accountantCanOpenStudentProfile(can: (key: string) => boolean): boolean {
  return can("students_create") || can("students_edit") || can("students_delete");
}

/**
 * An Accountant's Students permissions from their effective permission keys
 * (`useAccountantPermissions().can`: finance keys default true, every other key only with an
 * explicit `true` — has_finance_permission / has_operational_permission_*). Viewing needs no
 * key: the "students accountant read" policy lets every Accountant of the tenant read students.
 *
 * - Add student: off even with students_create. fn_admit_student passes can_create_students,
 *   but the form always saves a guardian, and guardians / student_guardians are writable only by
 *   HOSTEL_ADMIN / WARDEN (guardians_write_staff), so the admission would always be refused.
 *   Bulk import (guardian optional per row, each row through fn_admit_student) follows
 *   students_create.
 * - Edit / change status: students_edit (updateStudentDetails, fn_set_student_review_status ->
 *   can_edit_students). A guardian change is refused server-side (assertCanWriteGuardians).
 * - Archive / permanent delete: HOSTEL_ADMIN only (students_delete does not unlock them).
 * - Beds and move-out: no Accountant allocation board or move-out route exists, and holding a
 *   bed on admit inserts an agreement (agreements INSERT: HOSTEL_ADMIN / warden_can_write_scope).
 * - Finance: dues, Record payment and one-off charges follow the finance keys (on by default).
 * - KYC: fn_decide_kyc_document admits only HOSTEL_ADMIN / an assigned Warden, and an Accountant
 *   can't read student KYC documents, so the queue is hidden.
 * - Profile links: only with a student key (accountantCanOpenStudentProfile), matching the
 *   /accountant/students/$id route guard.
 */
export function accountantStudentsPermissions(can: (key: string) => boolean): StudentsPermissions {
  return {
    canCreate: false,
    canImport: can("students_create"),
    canEdit: can("students_edit"),
    canChangeStatus: can("students_edit"),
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
    canOpenDetail: accountantCanOpenStudentProfile(can),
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
