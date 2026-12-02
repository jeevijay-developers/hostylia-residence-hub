import {
  Ban,
  CircleCheck,
  CircleCheckBig,
  CircleDot,
  CircleHelp,
  Clock,
  MessageCircleQuestion,
  RotateCcw,
  UserCheck,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import type { ComplaintRow } from "@/lib/complaint";
import type { ComplaintStatus } from "@/schemas/complaint";

/** Filter buckets for the complaint lists. "all" shows every status. */
export type ComplaintStatusGroup = "open" | "in_progress" | "resolved" | "cancelled";
export type ComplaintFilter = "all" | ComplaintStatusGroup;

export interface ComplaintStatusMeta {
  /** Friendly pill label ("In progress") — never the raw enum. */
  label: string;
  tone: StudentTone;
  /** Shown with the label in pills / banners (status is always colour + icon + text). */
  icon: LucideIcon;
  group: ComplaintStatusGroup;
  /** Heading for the details page status banner. */
  heroTitle: string;
}

export const COMPLAINT_STATUS_META: Record<ComplaintStatus, ComplaintStatusMeta> = {
  OPEN: {
    label: "Open",
    tone: "info",
    icon: CircleDot,
    group: "open",
    heroTitle: "Complaint raised",
  },
  ASSIGNED: {
    label: "Assigned",
    tone: "info",
    icon: UserCheck,
    group: "open",
    heroTitle: "Assigned to staff",
  },
  REOPENED: {
    label: "Reopened",
    tone: "warning",
    icon: RotateCcw,
    group: "open",
    heroTitle: "Complaint reopened",
  },
  IN_PROGRESS: {
    label: "In progress",
    tone: "warning",
    icon: Clock,
    group: "in_progress",
    heroTitle: "Work in progress",
  },
  WAITING_FOR_STUDENT: {
    label: "Needs your reply",
    tone: "warning",
    icon: MessageCircleQuestion,
    group: "in_progress",
    heroTitle: "Waiting for your reply",
  },
  RESOLVED: {
    label: "Resolved",
    tone: "success",
    icon: CircleCheck,
    group: "resolved",
    heroTitle: "Complaint resolved",
  },
  CLOSED: {
    label: "Closed",
    tone: "success",
    icon: CircleCheckBig,
    group: "resolved",
    heroTitle: "Complaint closed",
  },
  CANCELLED: {
    label: "Cancelled",
    tone: "muted",
    icon: Ban,
    group: "cancelled",
    heroTitle: "Complaint cancelled",
  },
};

/** Meta for any status string; unknown values get a neutral, humanised fallback (never the raw enum). */
export function complaintStatusMeta(status: string): ComplaintStatusMeta {
  if (status in COMPLAINT_STATUS_META) {
    return COMPLAINT_STATUS_META[status as ComplaintStatus];
  }
  const words = status.toLowerCase().replace(/_/g, " ");
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return { label, tone: "muted", icon: CircleHelp, group: "open", heroTitle: label };
}

/** Tab labels for the list filters, in display order. */
export const COMPLAINT_FILTERS: ReadonlyArray<{ value: ComplaintFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "resolved", label: "Resolved" },
  { value: "cancelled", label: "Cancelled" },
];

export function matchesComplaintFilter(status: string, filter: ComplaintFilter): boolean {
  return filter === "all" || complaintStatusMeta(status).group === filter;
}

/** Counts per filter bucket (plus "all") for tab badges / stat tiles. */
export function countComplaintsByFilter(
  complaints: ReadonlyArray<Pick<ComplaintRow, "status">>,
): Record<ComplaintFilter, number> {
  const counts: Record<ComplaintFilter, number> = {
    all: complaints.length,
    open: 0,
    in_progress: 0,
    resolved: 0,
    cancelled: 0,
  };
  for (const c of complaints) counts[complaintStatusMeta(c.status).group] += 1;
  return counts;
}

/** Still being worked on (open or in-progress buckets). */
export function isActiveComplaint(c: Pick<ComplaintRow, "status">): boolean {
  const group = complaintStatusMeta(c.status).group;
  return group === "open" || group === "in_progress";
}

/**
 * UX mirror of the DB guards (fn_complaints_guard_self_update + fn_complaint_validate_status_transition):
 * a student may reopen only their own RESOLVED complaint while now() <= reopen_until.
 * CLOSED needs the Admin override, so it is never reopenable from the student app.
 */
export function isReopenable(
  c: Pick<ComplaintRow, "status" | "reopen_until">,
  now: number = Date.now(),
): boolean {
  if (c.status !== "RESOLVED" || !c.reopen_until) return false;
  const until = new Date(c.reopen_until).getTime();
  return !Number.isNaN(until) && now <= until;
}

/** Rating is offered once, for RESOLVED/CLOSED complaints that have not been rated yet. */
export function canRate(c: Pick<ComplaintRow, "status" | "rating">): boolean {
  return (c.status === "RESOLVED" || c.status === "CLOSED") && c.rating == null;
}

/** "Reopen available for 1 day 4 hours" style remainder; null when the window is closed/absent. */
export function reopenTimeLeft(
  c: Pick<ComplaintRow, "status" | "reopen_until">,
  now: number = Date.now(),
): string | null {
  if (!isReopenable(c, now) || !c.reopen_until) return null;
  const mins = Math.max(0, Math.floor((new Date(c.reopen_until).getTime() - now) / 60_000));
  if (mins < 60) return mins <= 1 ? "1 minute" : `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  const rem = hours % 24;
  const dayLabel = days === 1 ? "1 day" : `${days} days`;
  return rem ? `${dayLabel} ${rem === 1 ? "1 hour" : `${rem} hours`}` : dayLabel;
}

/** One-line explanation under the status banner on the details page. */
export function complaintStatusDescription(
  c: Pick<ComplaintRow, "status" | "reopen_until" | "resolution_summary">,
  now: number = Date.now(),
): string {
  switch (c.status) {
    case "OPEN":
      return "Your complaint has been raised and is waiting to be picked up by the hostel team.";
    case "ASSIGNED":
      return "A staff member has been assigned and will start working on it soon.";
    case "IN_PROGRESS":
      return "The hostel team is working on your complaint.";
    case "WAITING_FOR_STUDENT":
      return "The hostel team needs more information from you. Reply in the conversation below.";
    case "REOPENED":
      return "You reopened this complaint. The hostel team will look at it again.";
    case "RESOLVED": {
      const left = reopenTimeLeft(c, now);
      return left
        ? `Marked resolved by the hostel team. Not fixed? You can reopen it for ${left}.`
        : "Marked resolved by the hostel team.";
    }
    case "CLOSED":
      return "This complaint is closed.";
    case "CANCELLED":
      return "This complaint was cancelled.";
    default:
      return "The status of this complaint has changed.";
  }
}
