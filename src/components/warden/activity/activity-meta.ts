import {
  Activity,
  BedDouble,
  CalendarCheck,
  CircleCheck,
  DoorOpen,
  Megaphone,
  MessageSquareWarning,
  Receipt,
  UserCog,
  UserPlus,
  Utensils,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";

/** Filter buckets for the Recent Activity screen. */
export type ActivityCategory = "attendance" | "complaints" | "gate" | "mess" | "other";

export interface ActivityMeta {
  icon: LucideIcon;
  tone: StudentTone;
  category: ActivityCategory;
}

/**
 * Icon, tone and filter bucket for a `useRecentActivity` item type (the same
 * type strings ActivityIcon switches on). The tone is decorative — every row
 * also shows the type as text, so meaning never rests on colour alone.
 */
export function activityMeta(type: string): ActivityMeta {
  switch (type) {
    case "Attendance Submitted":
      return { icon: CalendarCheck, tone: "info", category: "attendance" };
    case "Complaint Resolved":
      return { icon: CircleCheck, tone: "success", category: "complaints" };
    case "Gate Pass Approved":
      return { icon: DoorOpen, tone: "success", category: "gate" };
    case "Gate Pass Requested":
      return { icon: DoorOpen, tone: "warning", category: "gate" };
    case "Menu Published":
      return { icon: Utensils, tone: "violet", category: "mess" };
    case "Student Added":
      return { icon: UserPlus, tone: "primary", category: "other" };
    case "Staff Invited":
      return { icon: UserCog, tone: "primary", category: "other" };
    case "Allocation Created":
      return { icon: BedDouble, tone: "primary", category: "other" };
    case "Payment Received":
      return { icon: Wallet, tone: "success", category: "other" };
    case "Invoice Created":
      return { icon: Receipt, tone: "primary", category: "other" };
    case "Notice Created":
      return { icon: Megaphone, tone: "primary", category: "other" };
    default:
      if (type.startsWith("Complaint")) {
        return { icon: MessageSquareWarning, tone: "warning", category: "complaints" };
      }
      return { icon: Activity, tone: "muted", category: "other" };
  }
}

const timeFmt = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** "6:30 pm" for today's events, "3 Dec, 6:30 pm" otherwise. */
export function formatActivityTime(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return "";
  return d.toDateString() === new Date().toDateString() ? timeFmt.format(d) : dateTimeFmt.format(d);
}
