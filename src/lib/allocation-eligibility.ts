/**
 * Which bed action a student offers, from their status and whether they hold an open allocation
 * (the statuses of uidx_allocations_active_student). Shared by the Students directory row menu,
 * the student profile header and the Allocate Bed dialog, so they never disagree. UI only:
 * fn_allocate_student_bed (BED1) and swap_allocation_bed re-check every rule.
 */

/** Student statuses that may be given a bed while they hold no open allocation (fn_allocate_student_bed). */
export const BED_ELIGIBLE_STUDENT_STATUSES = [
  "APPLICANT",
  "VERIFIED",
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVED_OUT",
] as const;

/**
 * - "change": holds a bed already, so the existing Change bed / swap flow.
 * - "assign": first bed for an applicant / verified student.
 * - "reallocate": a returning resident (moved out, or a live status left without a bed).
 * - null: no bed action (rejected, or any status a bed can't be given to).
 */
export type StudentBedAction = "assign" | "reallocate" | "change" | null;

export function studentBedAction(status: string, hasOpenAllocation: boolean): StudentBedAction {
  if (hasOpenAllocation) return "change";
  if (status === "APPLICANT" || status === "VERIFIED") return "assign";
  if (status === "MOVED_OUT" || status === "ACTIVE" || status === "NOTICE_GIVEN") {
    return "reallocate";
  }
  return null;
}

export const STUDENT_BED_ACTION_LABEL: Record<Exclude<StudentBedAction, null>, string> = {
  assign: "Assign bed",
  reallocate: "Re-allocate bed",
  change: "Change bed",
};
