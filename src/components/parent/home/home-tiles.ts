import type { ParentChild } from "@/lib/parent";

/** How many Home stat tiles the guardian flags allow (0 means the grid renders nothing). */
export function countParentHomeTiles(child: ParentChild): number {
  return [
    child.can_view_attendance,
    child.can_view_finance,
    child.can_view_gate_events,
    child.can_view_complaints,
  ].filter(Boolean).length;
}
