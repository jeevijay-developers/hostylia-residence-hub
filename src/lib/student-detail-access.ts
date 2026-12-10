import { linkOptions } from "@tanstack/react-router";

import { useAccountantPermissions, useWardenPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";

/**
 * Which app section the shared student detail workspace
 * (src/components/hostel/students/detail/*) is rendered in. It decides where
 * links go and which actions are offered. UI gating only: every action's
 * server function / RPC re-checks the caller's permissions, and RLS is the
 * real boundary (a section whose data RLS hides is left out, never shown as
 * an RLS-emptied zero).
 */
export type StudentDetailArea = "admin" | "warden" | "accountant";

/** What the signed-in staff member may see and do on a student's profile. */
export interface StudentDetailPermissions {
  /** Edit details + primary guardian. updateStudentDetails: HOSTEL_ADMIN or students_edit. */
  canEdit: boolean;
  /** Verify / back to applicant / reject / restore. fn_set_student_review_status: students_edit. */
  canChangeStatus: boolean;
  /** Record notice / start move-out. fn_staff_give_notice + complete_move_out: allocations_edit (and a move-out route). */
  canMoveOut: boolean;
  /** "Assign bed" link to the allocation board: allocations_view (page) + allocations_create. */
  canAllocate: boolean;
  /** "Change bed" link to the allocation board: allocations_view (page) + allocations_edit. */
  canChangeBed: boolean;
  /** Only used by the Add flow of StudentFormDialog; kept for its permission shape. */
  canAssignBedOnAdmit: boolean;
  /** Record an offline payment. record_manual_payment: payments_create (+ invoices_view to see what is owed). */
  canRecordPayment: boolean;
  /** One-off charge from the Edit dialog. fn_add_student_charge: invoices_create. */
  canAddCharge: boolean;
  /** Dues KPI + invoices list. invoices RLS: can_view_invoices (invoices_view). */
  canViewDues: boolean;
  /** Received KPI, payments list, deposit ledger. payments / deposit_ledger_entries RLS: payments_view. */
  canViewPayments: boolean;
  /** Fee plan names + rent / deposit snapshots in the allocation history. fee_plans RLS: fee_plans_view. */
  canViewFeePlans: boolean;
  /** KYC tile / pill / tab. documents RLS: admin + property staff; an Accountant reads only RECEIPT documents. */
  canViewKyc: boolean;
  /** Approve / reject KYC documents. fn_decide_kyc_document: HOSTEL_ADMIN or warden_can_write_scope. */
  canReviewKyc: boolean;
  /** Edit a guardian's phone. updateGuardianPhone: HOSTEL_ADMIN or warden_can_write_scope. */
  canEditGuardian: boolean;
  /** Confirm & link account. confirmStudentAdmission: HOSTEL_ADMIN or warden_can_write_scope. */
  canLinkAccount: boolean;
  /** Attendance KPI + tab. attendance RLS: can_view_attendance (attendance_view). */
  canViewAttendance: boolean;
  /** Complaints tab. complaints RLS: can_view_complaints (the coarse `complaints` key). */
  canViewComplaints: boolean;
}

/** Hostel Admin: everything (each action still re-checked server-side). */
export const ADMIN_STUDENT_DETAIL_PERMISSIONS: StudentDetailPermissions = {
  canEdit: true,
  canChangeStatus: true,
  canMoveOut: true,
  canAllocate: true,
  canChangeBed: true,
  canAssignBedOnAdmit: true,
  canRecordPayment: true,
  canAddCharge: true,
  canViewDues: true,
  canViewPayments: true,
  canViewFeePlans: true,
  canViewKyc: true,
  canReviewKyc: true,
  canEditGuardian: true,
  canLinkAccount: true,
  canViewAttendance: true,
  canViewComplaints: true,
};

/**
 * A Warden's profile permissions from `useWardenPermissions().can` (which
 * mirrors the SQL checkers — see warden-permissions.ts). Same keys as the
 * Students workspace (students-access.ts wardenStudentsPermissions). Under the
 * staff permission catalog (PRM1) a Warden's only finance keys are the optional
 * Cash collection pair (owner decision 2026-12-09, both off by default): "View
 * dues" (invoices_view) shows the dues and invoices, "Collect" (payments_create,
 * which requires View dues) adds Record payment. Payment history / deposit
 * ledger (payments_view), fee plans and one-off charges (invoices_create) are
 * never Warden keys, so those stay off — RLS hides that data from a Warden anyway.
 */
export function wardenStudentDetailPermissions(
  can: (key: string) => boolean,
): StudentDetailPermissions {
  const canViewAllocationsPage = can("allocations_view");
  return {
    canEdit: can("students_edit"),
    canChangeStatus: can("students_edit"),
    canMoveOut: can("allocations_edit"),
    canAllocate: canViewAllocationsPage && can("allocations_create"),
    canChangeBed: canViewAllocationsPage && can("allocations_edit"),
    canAssignBedOnAdmit: false,
    canRecordPayment: can("payments_create") && can("invoices_view"),
    canAddCharge: false,
    canViewDues: can("invoices_view"),
    canViewPayments: false,
    canViewFeePlans: false,
    canViewKyc: true,
    // Not permission keys: any Warden assigned to the property (warden_can_write_scope).
    canReviewKyc: true,
    canLinkAccount: true,
    // updateGuardianPhone is scope-checked; edits to a student's records follow students_edit.
    canEditGuardian: can("students_edit"),
    canViewAttendance: can("attendance_view"),
    canViewComplaints: can("complaints"),
  };
}

/**
 * An Accountant's profile permissions from `useAccountantPermissions().can`
 * (staff permission catalog, PRM1: finance keys and Reports only, an explicit
 * value wins, an absent key is the Accountant default — see staff-scope.ts).
 * An Accountant can never hold a students_* or other operational key, so
 * editing the record, attendance and complaints stay off. The Accountant app
 * has no allocation board or move-out route, and KYC review / guardian phone /
 * account linking are Admin-or-Warden server checks, so those stay off too.
 * (The /accountant/students/$id page that uses this is not reachable under
 * PRM1 — see students-access.ts accountantCanOpenStudentProfile.)
 */
export function accountantStudentDetailPermissions(
  can: (key: string) => boolean,
): StudentDetailPermissions {
  return {
    canEdit: false,
    canChangeStatus: false,
    canMoveOut: false,
    canAllocate: false,
    canChangeBed: false,
    canAssignBedOnAdmit: false,
    canRecordPayment: can("payments_create") && can("invoices_view"),
    canAddCharge: can("invoices_create"),
    canViewDues: can("invoices_view"),
    canViewPayments: can("payments_view"),
    canViewFeePlans: can("fee_plans_view"),
    // "documents accountant receipt read" admits RECEIPT documents only: KYC would read as empty.
    canViewKyc: false,
    canReviewKyc: false,
    canLinkAccount: false,
    canEditGuardian: false,
    canViewAttendance: false,
    canViewComplaints: false,
  };
}

/**
 * The signed-in staff member's profile permissions for `area`. Both permission
 * queries are role-gated, so only the matching one actually runs.
 */
export function useStudentDetailPermissions(area: StudentDetailArea): {
  permissions: StudentDetailPermissions;
  isLoading: boolean;
} {
  const roleQ = useResolvedRole();
  const warden = useWardenPermissions();
  const accountant = useAccountantPermissions();
  if (area === "admin") return { permissions: ADMIN_STUDENT_DETAIL_PERMISSIONS, isLoading: false };
  if (area === "warden") {
    return { permissions: wardenStudentDetailPermissions(warden.can), isLoading: warden.isLoading };
  }
  // The accountant query stays disabled until the role resolves; include that wait so
  // `can()` never briefly answers from the empty default bag.
  return {
    permissions: accountantStudentDetailPermissions(accountant.can),
    isLoading: roleQ.isLoading || accountant.isLoading,
  };
}

/* ------------------------------------------------------------------ links */

/** The students list in this area. */
export function studentListLink(area: StudentDetailArea) {
  if (area === "admin") return linkOptions({ to: "/admin/students" });
  if (area === "accountant") return linkOptions({ to: "/accountant/students" });
  return linkOptions({ to: "/warden/students" });
}

/** The move-out wizard for this student, or null where the area has none (Accountant). */
export function studentDetailMoveOutLink(area: StudentDetailArea, id: string) {
  if (area === "admin") {
    return linkOptions({ to: "/admin/students/$id/move-out", params: { id } });
  }
  if (area === "warden") return linkOptions({ to: "/warden/move-out/$id", params: { id } });
  return null;
}

/** The allocation board with this student preselected, or null where the area has none. */
export function studentDetailAllocationsLink(area: StudentDetailArea, studentId: string) {
  if (area === "admin") {
    return linkOptions({ to: "/admin/allocations", search: { student: studentId } });
  }
  if (area === "warden") {
    return linkOptions({ to: "/warden/allocations", search: { student: studentId } });
  }
  return null;
}

/** The property's invoice list in this area. */
export function studentInvoicesLink(area: StudentDetailArea) {
  if (area === "admin") return linkOptions({ to: "/admin/finance/invoices" });
  if (area === "accountant") return linkOptions({ to: "/accountant/invoices" });
  return linkOptions({ to: "/warden/invoices" });
}

/** The property's payments page in this area. */
export function studentPaymentsLink(area: StudentDetailArea) {
  if (area === "admin") return linkOptions({ to: "/admin/finance/payments" });
  if (area === "accountant") return linkOptions({ to: "/accountant/payments" });
  return linkOptions({ to: "/warden/payments" });
}

/** The property's attendance page in this area. */
export function studentAttendancePageLink(area: StudentDetailArea) {
  if (area === "admin") return linkOptions({ to: "/admin/attendance" });
  if (area === "accountant") return linkOptions({ to: "/accountant/attendance" });
  return linkOptions({ to: "/warden/attendance" });
}

/** The complaints page in this area with one complaint's details open. */
export function studentComplaintLink(area: StudentDetailArea, complaintId: string) {
  if (area === "admin") return linkOptions({ to: "/admin/complaints", search: { complaintId } });
  if (area === "accountant") {
    return linkOptions({ to: "/accountant/complaints", search: { complaintId } });
  }
  return linkOptions({ to: "/warden/complaints", search: { complaintId } });
}
