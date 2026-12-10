import { accountantCanOpenStudentProfile, studentDetailLink } from "@/lib/students-access";

/**
 * Which app section the shared Complaints workspace (src/components/hostel/complaints/*) is
 * rendered in: the property Complaints tab and /admin/complaints ("admin"), /warden/complaints
 * ("warden") or /accountant/complaints ("accountant"). It decides where links go, which actions
 * are offered and which write path status moves take (Admin: saveAdminComplaint; Warden and
 * Accountant: setStaffComplaintStatus). UI gating only: every write re-checks the caller
 * server-side, and RLS is the real boundary.
 */
export type ComplaintsArea = "admin" | "warden" | "accountant";

/** What the signed-in staff member may do in the Complaints workspace. */
export interface ComplaintsPermissions {
  /**
   * New complaint on a student's behalf (+ inline New category). saveAdminComplaint /
   * createComplaintCategory: HOSTEL_ADMIN only (complaints has no staff INSERT policy).
   */
  canCreate: boolean;
  /**
   * Assign / reassign a warden (Assign quick action, the row / details "Assign warden" action).
   * saveAdminComplaint plus listStaff for the warden list: both HOSTEL_ADMIN only. There is no
   * "edit complaint" permission: a raised complaint's content never changes (CMP1); only its status
   * and its assigned warden do.
   */
  canAssign: boolean;
  /**
   * Start working / Resolve. Admin: saveAdminComplaint. Warden: setStaffComplaintStatus, which
   * writes under the "complaints warden update" policy (can_manage_complaints: `complaints`,
   * block-scoped) and the status-transition / resolution-summary triggers.
   */
  canChangeStatus: boolean;
  /**
   * Reopen override for a resolved / closed complaint. fn_admin_reopen_complaint: HOSTEL_ADMIN
   * holding `complaint_reopen_override` (the button still asks can_override_reopen_complaint).
   */
  canReopenOverride: boolean;
  /** CSV of the filtered list: rows the caller can already read (can_view_complaints). */
  canExport: boolean;
  /** Link the student's name to their profile (students RLS: students_view for a Warden). */
  canViewStudents: boolean;
  /**
   * A Warden's own block. can_manage_complaints is block-scoped, so status moves are only offered
   * on complaints in this block. null = the whole property.
   */
  manageBlockId: string | null;
  /** Hide the room / block of an anonymous complaint (the Warden's strict identity view). */
  hideAnonymousLocation: boolean;
}

/** Hostel Admin: every Complaints action (each still re-checked server-side). */
export const ADMIN_COMPLAINTS_PERMISSIONS: ComplaintsPermissions = {
  canCreate: true,
  canAssign: true,
  canChangeStatus: true,
  canReopenOverride: true,
  canExport: true,
  canViewStudents: true,
  manageBlockId: null,
  hideAnonymousLocation: false,
};

/**
 * A Warden's Complaints permissions from their effective permission keys
 * (`useWardenPermissions().can`, which mirrors the SQL checkers — see warden-permissions.ts).
 * Complaints has one coarse key, `complaints`, behind both can_view_complaints (read +
 * conversation) and can_manage_complaints (update). Create / assign / reopen override stay
 * Hostel-Admin-only.
 */
export function wardenComplaintsPermissions(
  can: (key: string) => boolean,
  blockId: string | null,
): ComplaintsPermissions {
  const canManage = can("complaints");
  return {
    canCreate: false,
    canAssign: false,
    canChangeStatus: canManage,
    canReopenOverride: false,
    canExport: canManage,
    canViewStudents: can("students_view"),
    manageBlockId: blockId,
    hideAnonymousLocation: true,
  };
}

/**
 * An Accountant's Complaints permissions from their effective permission keys
 * (`useAccountantPermissions().can`). Under the staff permission catalog (PRM1,
 * src/schemas/staff-permissions.ts) `complaints` is a Warden-only key: an Accountant can never hold
 * it (the database rejects storing it and can_view_complaints / can_manage_complaints ignore it), so
 * every flag below resolves to off and the Accountant has no Complaints page. Kept so the shared
 * workspace keeps one permission shape per area. Student names never link
 * (accountantCanOpenStudentProfile); anonymous complaints keep the strict identity view (no room /
 * block).
 */
export function accountantComplaintsPermissions(
  can: (key: string) => boolean,
  blockId: string | null,
): ComplaintsPermissions {
  const canManage = can("complaints");
  return {
    canCreate: false,
    canAssign: false,
    canChangeStatus: canManage,
    canReopenOverride: false,
    canExport: canManage,
    canViewStudents: accountantCanOpenStudentProfile(can),
    manageBlockId: blockId,
    hideAnonymousLocation: true,
  };
}

/** Whether status moves may be offered on this complaint (block scope for a Warden / Accountant). */
export function canChangeComplaintStatus(
  permissions: ComplaintsPermissions,
  complaint: { block_id: string | null },
): boolean {
  if (!permissions.canChangeStatus) return false;
  return !permissions.manageBlockId || permissions.manageBlockId === complaint.block_id;
}

/** Statuses whose complaint can still get (or change) its warden: the work is not done yet. */
const ASSIGNABLE_COMPLAINT_STATUSES: readonly string[] = [
  "OPEN",
  "REOPENED",
  "ASSIGNED",
  "IN_PROGRESS",
  "WAITING_FOR_STUDENT",
];

/**
 * Whether the "Assign warden" / "Reassign warden" action may be offered on this complaint
 * (Hostel Admin, complaint not yet resolved / closed / cancelled). saveAdminComplaint re-checks it.
 */
export function canAssignComplaintWarden(
  permissions: ComplaintsPermissions,
  complaint: { status: string },
): boolean {
  return permissions.canAssign && ASSIGNABLE_COMPLAINT_STATUSES.includes(complaint.status);
}

/** Room / block shown for a complaint, or nulls when this area hides an anonymous one's place. */
export function complaintLocation(
  permissions: ComplaintsPermissions,
  complaint: { is_anonymous: boolean; room_number: string | null; block_name: string | null },
): { room: string | null; block: string | null } {
  if (complaint.is_anonymous && permissions.hideAnonymousLocation) {
    return { room: null, block: null };
  }
  return { room: complaint.room_number, block: complaint.block_name };
}

/** The complaint's student profile page in this area (never for an anonymous complaint). */
export function complaintStudentLink(
  area: ComplaintsArea,
  permissions: ComplaintsPermissions,
  complaint: { is_anonymous: boolean; student_id: string | null },
) {
  if (complaint.is_anonymous || !complaint.student_id || !permissions.canViewStudents) return null;
  return studentDetailLink(area, complaint.student_id);
}
