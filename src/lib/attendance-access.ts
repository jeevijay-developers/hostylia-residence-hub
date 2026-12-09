import { linkOptions } from "@tanstack/react-router";

/**
 * Which app section the shared Attendance workspace
 * (src/components/attendance/workspace/AttendanceWorkspace.tsx) is rendered in,
 * and what the signed-in staff member may do there. UI gating only: every
 * write goes through bulkMarkAttendance / review_leave_request / a plain
 * attendance delete, all re-checked by the block-scoped attendance policies
 * (can_{view,create,edit,delete}_attendance), which the workspace also asks
 * per block through getAttendanceScope.
 *
 * "accountant" is /accountant/attendance, which reused the Warden page for an
 * Accountant granted Attendance. Under the staff permission catalog (PRM1)
 * attendance keys are Warden-only, so an Accountant can no longer be granted
 * it and the route's attendance_view guard always refuses them.
 */
export type AttendanceArea = "admin" | "warden" | "accountant";

export interface AttendancePermissions {
  /** Mark Present / Absent / Late (bulkMarkAttendance upsert: attendance_create, plus attendance_edit for an existing mark). */
  canMark: boolean;
  /** Clear a saved mark (attendance DELETE policy: attendance_delete). */
  canClear: boolean;
  /** Approve / reject leave requests (review_leave_request: can_edit_attendance, attendance_edit). */
  canReviewLeave: boolean;
  /** Download the day's roster as CSV. */
  canExport: boolean;
  /** The monthly attendance summary (Reports module: reports_view). */
  canViewReports: boolean;
  /**
   * Link roster names to the student's profile. Admin and Warden: always. Accountant: never under
   * PRM1 (students-access.ts accountantCanOpenStudentProfile), matching the
   * /accountant/students/$id route guard.
   */
  canOpenStudent: boolean;
}

/** Hostel Admin: everything (each action still re-checked server-side). */
export const ADMIN_ATTENDANCE_PERMISSIONS: AttendancePermissions = {
  canMark: true,
  canClear: true,
  canReviewLeave: true,
  canExport: true,
  canViewReports: true,
  canOpenStudent: true,
};

/**
 * A Warden's (or attendance-granted Accountant's) Attendance permissions from
 * their effective keys (`useStaffPermissions().can`, which mirrors the SQL
 * checkers for either role). Viewing is the route's own guard
 * (attendance_view). The day-roster CSV stays off: PRD §7 gives Wardens no
 * Export on the Attendance module — their attendance export is the monthly
 * summary under Reports (reports_view, "VX assigned").
 */
export function staffAttendancePermissions(
  can: (key: string) => boolean,
  { canOpenStudent = true }: { canOpenStudent?: boolean } = {},
): AttendancePermissions {
  return {
    canMark: can("attendance_create") || can("attendance_edit"),
    canClear: can("attendance_delete"),
    canReviewLeave: can("attendance_edit"),
    canExport: false,
    canViewReports: can("reports_view"),
    canOpenStudent,
  };
}

/** The student's profile page in this area. */
export function attendanceStudentLink(area: AttendanceArea, id: string) {
  if (area === "admin") return linkOptions({ to: "/admin/students/$id", params: { id } });
  if (area === "accountant") {
    return linkOptions({ to: "/accountant/students/$id", params: { id } });
  }
  return linkOptions({ to: "/warden/students/$id", params: { id } });
}
