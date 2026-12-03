/**
 * Display vocabulary for the parent Attendance + Home screens: status
 * tone/icon/label keys, session label keys, IST month helpers and en-IN date
 * formatting. Pure (no React).
 *
 * Status values mirror the `attendance.status` CHECK constraint:
 *   PRESENT | ABSENT | LATE | ON_LEAVE | OUT_PASS | NOT_MARKED
 */
import {
  Briefcase,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  Clock,
  DoorOpen,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import { IST_TIME_ZONE } from "@/lib/ist";

export interface AttendanceStatusMeta {
  /** i18n key under `parent.attendance.status.*` — never show the raw enum. */
  labelKey: string;
  tone: StudentTone;
  icon: LucideIcon;
}

const STATUS_META: Record<string, AttendanceStatusMeta> = {
  PRESENT: { labelKey: "parent.attendance.status.present", tone: "success", icon: CircleCheck },
  ABSENT: { labelKey: "parent.attendance.status.absent", tone: "danger", icon: CircleX },
  LATE: { labelKey: "parent.attendance.status.late", tone: "warning", icon: Clock },
  ON_LEAVE: { labelKey: "parent.attendance.status.onLeave", tone: "info", icon: Briefcase },
  OUT_PASS: { labelKey: "parent.attendance.status.outPass", tone: "violet", icon: DoorOpen },
  NOT_MARKED: {
    labelKey: "parent.attendance.status.notMarked",
    tone: "muted",
    icon: CircleDashed,
  },
};

const UNKNOWN_META: AttendanceStatusMeta = {
  labelKey: "parent.attendance.status.unknown",
  tone: "muted",
  icon: CircleHelp,
};

export function attendanceStatusMeta(status: string): AttendanceStatusMeta {
  return STATUS_META[status] ?? UNKNOWN_META;
}

/** Statuses where the warden records a reason (mandatory in bulkMarkAttendance's schema). */
export const REASON_STATUSES: ReadonlySet<string> = new Set(["ABSENT", "ON_LEAVE", "LATE"]);

const SESSION_KEYS: Record<string, string> = {
  DAILY: "parent.attendance.session.daily",
  MORNING: "parent.attendance.session.morning",
  EVENING: "parent.attendance.session.evening",
};

/** i18n key for a session, or null for an unknown value (caller falls back to a humanised label). */
export function attendanceSessionKey(session: string): string | null {
  return SESSION_KEYS[session] ?? null;
}

export function humanise(value: string): string {
  const words = value.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ─── Months ("YYYY-MM", India time) ────────────────────────────────────────

/** Current month in IST (the properties.timezone default) as "YYYY-MM". */
export function currentMonthIst(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: IST_TIME_ZONE }).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** First and last calendar day of the month as "YYYY-MM-DD". */
export function monthBounds(month: string): { start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

const monthYearFmt = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });

/** "November 2026" */
export function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return monthYearFmt.format(new Date(y, m - 1, 1));
}

const shortMonthYearFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" });

/** "Sept 2026" — for narrow rows where the long label would be cut off. */
export function formatShortMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return shortMonthYearFmt.format(new Date(y, m - 1, 1));
}

// ─── Dates ─────────────────────────────────────────────────────────────────

const weekdayDayMonthFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** Calendar date "2026-11-15" -> "Sun, 15 Nov" (parsed as a local date, no timezone shift). */
export function formatAttendanceDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return weekdayDayMonthFmt.format(new Date(y, m - 1, d));
}

const dayMonthFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: IST_TIME_ZONE,
});
const clockFmt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: IST_TIME_ZONE,
});

/** Timestamp -> "15 Nov, 10:24 AM" (IST). */
export function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${dayMonthFmt.format(d)}, ${clockFmt.format(d)}`;
}
