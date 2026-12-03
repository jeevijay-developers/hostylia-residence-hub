import {
  CalendarCheck,
  FileText,
  Footprints,
  IdCard,
  Megaphone,
  MessageSquarePlus,
  MessageSquareWarning,
  ReceiptText,
  Wallet,
  DoorClosed,
  type LucideIcon,
} from "lucide-react";

import type { ParentChild } from "@/lib/parent";

/** "PENDING_REVIEW" -> "Pending review"; null for empty input. Never shows a raw enum. */
export function humaniseStatus(value: string | null | undefined): string | null {
  if (!value) return null;
  const words = value.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Translate = (key: string, options: { defaultValue: string }) => string;

/** "Local guardian" / "LOCAL_GUARDIAN" -> "LOCAL_GUARDIAN" (i18n leaf). */
function enumKey(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
}

/**
 * student_guardians.relationship is free text (staff pick "Father", "Mother",
 * ... or type their own). Known values are translated via
 * parent.profileScreen.relationships.*; anything else is shown humanised.
 */
export function relationshipLabel(t: Translate, value: string | null | undefined): string | null {
  const fallback = humaniseStatus(value);
  if (!value || !fallback) return null;
  return t(`parent.profileScreen.relationships.${enumKey(value)}`, { defaultValue: fallback });
}

/** guardians.status (ACTIVE / INACTIVE / BLOCKED), translated with a humanised fallback. */
export function guardianStatusLabel(t: Translate, value: string | null | undefined): string | null {
  const fallback = humaniseStatus(value);
  if (!value || !fallback) return null;
  return t(`parent.profileScreen.guardianStatuses.${enumKey(value)}`, { defaultValue: fallback });
}

/** students.status label, translated; `fallback` is the student module's English label. */
export function childStatusLabel(t: Translate, value: string, fallback: string): string {
  return t(`parent.profileScreen.childStatuses.${enumKey(value)}`, { defaultValue: fallback });
}

export type ParentAccessFlag = keyof Pick<
  ParentChild,
  | "can_view_child_profile"
  | "can_view_attendance"
  | "can_view_gate_events"
  | "can_view_finance"
  | "can_pay_fees"
  | "can_view_complaints"
  | "can_create_complaints"
  | "can_view_notices"
  | "can_view_room_allocation"
  | "can_view_documents"
>;

/**
 * Read-only "what you can see" list for a linked child, in display order.
 * `key` is the i18n leaf under parent.profileScreen.access.*.
 */
export const PARENT_ACCESS_ITEMS: ReadonlyArray<{
  flag: ParentAccessFlag;
  key: string;
  icon: LucideIcon;
}> = [
  { flag: "can_view_child_profile", key: "profile", icon: IdCard },
  { flag: "can_view_attendance", key: "attendance", icon: CalendarCheck },
  { flag: "can_view_gate_events", key: "gatePass", icon: Footprints },
  { flag: "can_view_finance", key: "finance", icon: ReceiptText },
  { flag: "can_pay_fees", key: "payFees", icon: Wallet },
  { flag: "can_view_complaints", key: "complaints", icon: MessageSquareWarning },
  { flag: "can_create_complaints", key: "raiseComplaints", icon: MessageSquarePlus },
  { flag: "can_view_notices", key: "notices", icon: Megaphone },
  { flag: "can_view_room_allocation", key: "room", icon: DoorClosed },
  { flag: "can_view_documents", key: "documents", icon: FileText },
];
