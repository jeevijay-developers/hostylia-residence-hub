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
  SquareArrowRight,
  TimerOff,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import type { Tables } from "@/integrations/supabase/types";

export type GatePassRow = Tables<"gate_passes">;

/** Filter buckets for the "My Requests" tabs. "all" shows every status. */
export type GatePassFilter = "all" | "pending" | "approved" | "rejected";

export interface GatePassStatusMeta {
  /** Short pill label ("Approved"). */
  label: string;
  tone: StudentTone;
  /** Icon inside the status pill (always shown with the label). */
  pillIcon: LucideIcon;
  /** Icon inside the row's tinted tile. */
  tileIcon: LucideIcon;
  /** Heading on the details page status banner. */
  heroTitle: string;
  /** Tab bucket; null = only listed under "All". */
  bucket: Exclude<GatePassFilter, "all"> | null;
}

const STATUS_META: Record<string, GatePassStatusMeta> = {
  DRAFT: {
    label: "Draft",
    tone: "muted",
    pillIcon: FilePen,
    tileIcon: FilePen,
    heroTitle: "Draft",
    bucket: "pending",
  },
  PENDING_WARDEN: {
    label: "Pending",
    tone: "warning",
    pillIcon: Clock,
    tileIcon: Hourglass,
    heroTitle: "Pending approval",
    bucket: "pending",
  },
  PENDING_PARENT: {
    label: "Pending",
    tone: "warning",
    pillIcon: Clock,
    tileIcon: Hourglass,
    heroTitle: "Pending approval",
    bucket: "pending",
  },
  APPROVED: {
    label: "Approved",
    tone: "success",
    pillIcon: CircleCheck,
    tileIcon: SquareArrowRight,
    heroTitle: "Approved",
    bucket: "approved",
  },
  ACTIVE: {
    label: "Out now",
    tone: "success",
    pillIcon: LogOut,
    tileIcon: LogOut,
    heroTitle: "You are out",
    bucket: "approved",
  },
  COMPLETED: {
    label: "Completed",
    tone: "info",
    pillIcon: CircleCheckBig,
    tileIcon: LogIn,
    heroTitle: "Completed",
    bucket: "approved",
  },
  REJECTED: {
    label: "Rejected",
    tone: "danger",
    pillIcon: CircleX,
    tileIcon: CircleX,
    heroTitle: "Rejected",
    bucket: "rejected",
  },
  EXPIRED: {
    label: "Expired",
    tone: "muted",
    pillIcon: TimerOff,
    tileIcon: TimerOff,
    heroTitle: "Expired",
    bucket: null,
  },
  CANCELLED: {
    label: "Cancelled",
    tone: "muted",
    pillIcon: Ban,
    tileIcon: Ban,
    heroTitle: "Cancelled",
    bucket: null,
  },
};

export function gatePassStatusMeta(status: string): GatePassStatusMeta {
  const known = STATUS_META[status];
  if (known) return known;
  const words = status.toLowerCase().replace(/_/g, " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return {
    label,
    tone: "muted",
    pillIcon: CircleHelp,
    tileIcon: CircleHelp,
    heroTitle: label,
    bucket: null,
  };
}

export function matchesFilter(status: string, filter: GatePassFilter): boolean {
  return filter === "all" || gatePassStatusMeta(status).bucket === filter;
}

/** Statuses a student may move to CANCELLED from this UI (RLS gp_student_cancel + guard trigger). */
export const CANCELLABLE_STATUSES = ["PENDING_WARDEN", "PENDING_PARENT", "APPROVED"] as const;

export function isCancellable(status: string): boolean {
  return (CANCELLABLE_STATUSES as readonly string[]).includes(status);
}

/** A QR is only issued (reissueGatePassQrToken) and scannable for these statuses. */
export function isScannable(status: string): boolean {
  return status === "APPROVED" || status === "ACTIVE";
}

/** One-line explanation under the status banner on the details page. */
export function gatePassStatusDescription(pass: GatePassRow, canWrite: boolean): string {
  switch (pass.status) {
    case "DRAFT":
      return "This request is saved as a draft and has not been reviewed yet.";
    case "PENDING_WARDEN":
      return "Your request is waiting for the warden's approval.";
    case "PENDING_PARENT":
      return "Your request is waiting for approval.";
    case "APPROVED":
      return canWrite
        ? "Your gate pass has been approved. Show the QR below at the gate."
        : "Your gate pass has been approved.";
    case "ACTIVE":
      return "You have been scanned out. Scan the same QR at the gate when you return.";
    case "COMPLETED":
      return "You have been scanned back in. This pass is closed.";
    case "REJECTED":
      return pass.decision_reason?.trim()
        ? `Reason: ${pass.decision_reason.trim()}`
        : "The warden did not approve this request.";
    case "EXPIRED":
      return "The expected return time passed before this pass was used.";
    case "CANCELLED":
      return "This request was cancelled.";
    default:
      return "The status of this pass has changed.";
  }
}

// ─── Date formatting ───────────────────────────────────────────────────────

const dayMonth = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const dayMonthYear = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const clock = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

function parse(iso: string): Date | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "20 Nov, 5:38 PM" */
export function formatShortDateTime(iso: string): string {
  const d = parse(iso);
  return d ? `${dayMonth.format(d)}, ${clock.format(d)}` : "—";
}

/** "20 Nov 2026, 5:38 PM" */
export function formatLongDateTime(iso: string): string {
  const d = parse(iso);
  return d ? `${dayMonthYear.format(d)}, ${clock.format(d)}` : "—";
}

/** "20 Nov, 5:38 PM – 23 Nov, 5:39 PM" */
export function formatPassWindow(outAt: string, expectedInAt: string): string {
  return `${formatShortDateTime(outAt)} – ${formatShortDateTime(expectedInAt)}`;
}

/** "21:00" / "21:00:00" -> "9:00 PM"; null for anything that isn't a valid HH:MM. */
export function formatClockTime(hhmm: string): string | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(hhmm.trim());
  if (!m) return null;
  const d = new Date(2000, 0, 1, Number(m[1]), Number(m[2]));
  return clock.format(d);
}

// ─── QR token helpers (Web Crypto) ─────────────────────────────────────────

export function randomHex(len = 24): string {
  const b = new Uint8Array(len);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
