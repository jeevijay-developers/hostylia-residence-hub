import { linkOptions } from "@tanstack/react-router";

/**
 * Which app section the shared Room Allocation workspace (src/components/hostel/allocation/*)
 * is rendered in. It decides where links go (Admin vs Warden routes) and which actions are
 * offered. UI gating only: createAllocation / swap_allocation_bed / setBedStatus /
 * fn_admit_student re-check the caller server-side, and RLS is the real boundary.
 */
export type AllocationArea = "admin" | "warden";

/** What the signed-in staff member may do in the Room Allocation workspace. */
export interface AllocationPermissions {
  /** New allocation into a vacant bed. createAllocation (allocations RLS): allocations_create. */
  canCreate: boolean;
  /** Change room / swap. swap_allocation_bed: HOSTEL_ADMIN or warden write scope (allocations_edit). */
  canEdit: boolean;
  /** Maintenance / blocked on a bed. fn_can_manage_bed_status: rooms_beds_edit. */
  canManageBedStatus: boolean;
  /** Bulk allocation = Students CSV import; every row goes through fn_admit_student: students_create. */
  canImport: boolean;
  /** "Allocation Report" tile → the reports page (reports_view for a Warden). */
  canViewReports: boolean;
  /** "Manage fee plans" link in Allocation Rules (fee_plans_view for a Warden). */
  canViewFeePlans: boolean;
  /** "Manage beds" → the Rooms & Beds page (rooms_beds_view for a Warden). */
  canViewRoomsBeds: boolean;
  /** Occupant names link to the student's profile (students_view for a Warden). */
  canViewStudents: boolean;
}

/** Hostel Admin: everything (each action still re-checked server-side). */
export const ADMIN_ALLOCATION_PERMISSIONS: AllocationPermissions = {
  canCreate: true,
  canEdit: true,
  canManageBedStatus: true,
  canImport: true,
  canViewReports: true,
  canViewFeePlans: true,
  canViewRoomsBeds: true,
  canViewStudents: true,
};

/** A Warden's permissions from their effective keys (`useWardenPermissions().can`). */
export function wardenAllocationPermissions(can: (key: string) => boolean): AllocationPermissions {
  return {
    canCreate: can("allocations_create"),
    canEdit: can("allocations_edit"),
    canManageBedStatus: can("rooms_beds_edit"),
    canImport: can("students_create"),
    canViewReports: can("reports_view"),
    canViewFeePlans: can("fee_plans_view"),
    canViewRoomsBeds: can("rooms_beds_view"),
    canViewStudents: can("students_view"),
  };
}

/** The reports page (occupancy report) in this area. */
export function allocationReportsLink(area: AllocationArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/reports" })
    : linkOptions({ to: "/warden/reports" });
}

/** The fee plans page in this area. */
export function feePlansLink(area: AllocationArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/finance/fee-plans" })
    : linkOptions({ to: "/warden/fee-plans" });
}

/**
 * Rooms & Beds management in this area: the property's Rooms tab for Admin (needs the
 * slug; null until it loads), the Warden's own /warden/rooms-beds board.
 */
export function roomsBedsLink(area: AllocationArea, slug: string | null) {
  if (area === "warden") return linkOptions({ to: "/warden/rooms-beds" });
  return slug ? linkOptions({ to: "/admin/properties/$slug/rooms", params: { slug } }) : null;
}

/** A student's profile page in this area. */
export function allocationStudentLink(area: AllocationArea, id: string) {
  return area === "admin"
    ? linkOptions({ to: "/admin/students/$id", params: { id } })
    : linkOptions({ to: "/warden/students/$id", params: { id } });
}
