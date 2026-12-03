import {
  Ban,
  CircleCheck,
  CircleCheckBig,
  CircleHelp,
  CircleX,
  Clock,
  FilePen,
  Hourglass,
  LogIn,
  LogOut,
  TimerOff,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import type { GateEventRow, GatePassRow, VisitorRow } from "@/lib/ops";

/* ------------------------------------------------------------------ types */

export type RoomAllocation = { status: string; rooms?: { room_number: string } | null };

export type PassWithStudent = GatePassRow & {
  students?: { full_name?: string; allocations?: RoomAllocation[] } | null;
};

export type VisitorWithRelations = VisitorRow & {
  students?: {
    full_name?: string;
    allocations?: RoomAllocation[];
  } | null;
};

export type FeedEvent = GateEventRow & {
  students?: { full_name?: string; allocations?: RoomAllocation[] } | null;
  visitors?: {
    name?: string;
    phone?: string;
    students?: { full_name?: string; allocations?: RoomAllocation[] } | null;
  } | null;
};

export type ApprovalFilter = "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED";
export type VisitorView = "all" | "expected" | "inside" | "checked_out";
export type FeedFilter = "all" | "entry" | "exit" | "alerts";

/** Gate-pass statuses each Approvals filter loads (server-side `status in (...)`). */
export const APPROVAL_FILTER_STATUSES: Record<ApprovalFilter, string[]> = {
  PENDING: ["PENDING_WARDEN", "PENDING_PARENT"],
  APPROVED: ["APPROVED", "ACTIVE", "COMPLETED"],
  REJECTED: ["REJECTED"],
  EXPIRED: ["EXPIRED"],
};

export const NO_PERMISSION = "You do not have permission to do this.";

/** UTC calendar date, exactly as the page has always compared `*_at.slice(0, 10)` against. */
export function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

/* ---------------------------------------------------------------- helpers */

export function roomOf(allocations: RoomAllocation[] | undefined): string | undefined {
  return allocations?.find((a) => a.status === "ACTIVE")?.rooms?.room_number;
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

const AVATAR_TONES: StudentTone[] = ["info", "success", "warning", "primary", "violet"];

/** Stable-per-row decorative avatar tone (identity only, never a status). */
export function avatarToneAt(index: number): StudentTone {
  return AVATAR_TONES[index % AVATAR_TONES.length] ?? "primary";
}

/* ------------------------------------------------------------ status meta */

export interface GateStatusMeta {
  label: string;
  tone: StudentTone;
  icon: LucideIcon;
}

const PASS_STATUS: Record<string, GateStatusMeta> = {
  DRAFT: { label: "Draft", tone: "muted", icon: FilePen },
  PENDING_WARDEN: { label: "Needs approval", tone: "warning", icon: Hourglass },
  PENDING_PARENT: { label: "Awaiting parent", tone: "info", icon: UserRound },
  APPROVED: { label: "Approved", tone: "success", icon: CircleCheck },
  ACTIVE: { label: "Out now", tone: "warning", icon: LogOut },
  COMPLETED: { label: "Returned", tone: "success", icon: CircleCheckBig },
  REJECTED: { label: "Rejected", tone: "danger", icon: CircleX },
  EXPIRED: { label: "Expired", tone: "muted", icon: TimerOff },
  CANCELLED: { label: "Cancelled", tone: "muted", icon: Ban },
};

const VISITOR_STATUS: Record<string, GateStatusMeta> = {
  REQUESTED: { label: "Expected", tone: "info", icon: Clock },
  APPROVED: { label: "Approved", tone: "success", icon: CircleCheck },
  CHECKED_IN: { label: "Inside", tone: "success", icon: LogIn },
  CHECKED_OUT: { label: "Checked out", tone: "muted", icon: LogOut },
  REJECTED: { label: "Rejected", tone: "danger", icon: CircleX },
  EXPIRED: { label: "Expired", tone: "muted", icon: TimerOff },
  CANCELLED: { label: "Cancelled", tone: "muted", icon: Ban },
};

function fallbackMeta(status: string): GateStatusMeta {
  const words = status.toLowerCase().replace(/_/g, " ");
  return {
    label: words.charAt(0).toUpperCase() + words.slice(1),
    tone: "muted",
    icon: CircleHelp,
  };
}

export function passStatusMeta(status: string): GateStatusMeta {
  return PASS_STATUS[status] ?? fallbackMeta(status);
}

export function visitorStatusMeta(status: string): GateStatusMeta {
  return VISITOR_STATUS[status] ?? fallbackMeta(status);
}

/* ------------------------------------------------------------------ dates */

const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "20 Nov, 5:38 pm" */
export function formatGateDateTime(iso: string | null | undefined): string {
  const d = parse(iso);
  return d ? `${dayMonth.format(d)}, ${clock.format(d)}` : "—";
}

/** "20 Nov 2026, 5:38 pm" */
export function formatGateLongDateTime(iso: string | null | undefined): string {
  const d = parse(iso);
  return d ? `${dayMonthYear.format(d)}, ${clock.format(d)}` : "—";
}

/** "20 Nov" */
export function formatGateDay(iso: string | null | undefined): string {
  const d = parse(iso);
  return d ? dayMonth.format(d) : "—";
}

/** "5:38 pm" */
export function formatGateClock(iso: string | null | undefined): string {
  const d = parse(iso);
  return d ? clock.format(d) : "—";
}
