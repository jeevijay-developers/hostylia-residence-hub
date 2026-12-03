import type { ParentChild } from "@/lib/parent";

/** First letter of the child's name for avatar fallbacks ("?" when empty). */
export function childInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || "?";
}

/**
 * "Room 204 · Bed A" (or just the building name when no room is on record)
 * for the switcher's secondary line. Null whenever the guardian may not see
 * room allocation — never reveal placement without `can_view_room_allocation`.
 */
export function childPlacementLine(child: ParentChild): string | null {
  if (!child.can_view_room_allocation) return null;
  if (child.room_number) {
    return child.bed_code
      ? `Room ${child.room_number} · Bed ${child.bed_code}`
      : `Room ${child.room_number}`;
  }
  return child.property_name || null;
}

/** "204 · Bed A" for the header strip's Room cell (null when not allowed or not allocated). */
export function childRoomValue(child: ParentChild): string | null {
  if (!child.can_view_room_allocation || !child.room_number) return null;
  return child.bed_code ? `${child.room_number} · Bed ${child.bed_code}` : child.room_number;
}
