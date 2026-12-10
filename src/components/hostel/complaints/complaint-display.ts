import { useMemo } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Armchair,
  CheckCircle2,
  CircleDot,
  Clock,
  Droplets,
  Flame,
  Hourglass,
  Loader,
  Lock,
  Minus,
  PlayCircle,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Tag,
  UserCheck,
  UserPlus,
  UtensilsCrossed,
  Wifi,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useCanOverrideReopen } from "@/lib/complaint";
import { canChangeComplaintStatus, type ComplaintsPermissions } from "@/lib/complaints-access";
import type { PropertyComplaint, SlaTone } from "@/lib/property-complaints";
import { COMPLAINT_STATUS_TRANSITIONS, type ComplaintStatus } from "@/schemas/complaint";

/** Display metadata (labels, icons, semantic tones) shared by the Complaints workspace. */

export const STATUS_META: Record<string, { label: string; icon: LucideIcon; className: string }> = {
  OPEN: { label: "Open", icon: CircleDot, className: "bg-info/10 text-info" },
  REOPENED: { label: "Reopened", icon: RotateCcw, className: "bg-warning/10 text-warning" },
  WAITING_FOR_STUDENT: {
    label: "Waiting for student",
    icon: Hourglass,
    className: "bg-warning/10 text-warning",
  },
  ASSIGNED: { label: "Assigned", icon: UserCheck, className: "bg-chart-cat-2/10 text-chart-cat-2" },
  IN_PROGRESS: {
    label: "In progress",
    icon: Loader,
    className: "bg-chart-cat-1/10 text-chart-cat-1 dark:text-info",
  },
  RESOLVED: { label: "Resolved", icon: CheckCircle2, className: "bg-success/10 text-success" },
  CLOSED: { label: "Closed", icon: Lock, className: "bg-muted text-muted-foreground" },
  CANCELLED: { label: "Cancelled", icon: XCircle, className: "bg-muted text-muted-foreground" },
};

export function statusLabel(status: string) {
  return STATUS_META[status]?.label ?? status.replaceAll("_", " ").toLowerCase();
}

export const PRIORITY_META: Record<string, { label: string; icon: LucideIcon; className: string }> =
  {
    URGENT: { label: "Urgent", icon: Flame, className: "bg-destructive/10 text-destructive" },
    HIGH: { label: "High", icon: ArrowUp, className: "bg-warning/10 text-warning" },
    MEDIUM: { label: "Medium", icon: Minus, className: "bg-info/10 text-info" },
    LOW: { label: "Low", icon: ArrowDown, className: "bg-muted text-muted-foreground" },
  };

/** Icon for a category by its (admin-editable) name; anything unrecognised gets a tag. */
export function categoryIcon(name: string | null | undefined): LucideIcon {
  const n = (name ?? "").toLowerCase();
  if (/wi-?fi|internet|network/.test(n)) return Wifi;
  if (/plumb|water|tap|drain/.test(n)) return Droplets;
  if (/electric|power|light/.test(n)) return Zap;
  if (/mess|food|kitchen/.test(n)) return UtensilsCrossed;
  if (/furniture|bed|chair|cupboard/.test(n)) return Armchair;
  if (/clean|hygiene|housekeep|pest/.test(n)) return Sparkles;
  if (/secur|safety|gate|lock/.test(n)) return ShieldAlert;
  return Tag;
}

export const SLA_TONE: Record<
  SlaTone,
  { icon: LucideIcon; className: string; text: string; accent: string }
> = {
  ok: {
    icon: Clock,
    className: "bg-success/10 text-success",
    text: "text-success",
    accent: "border-l-success",
  },
  warn: {
    icon: Clock,
    className: "bg-warning/10 text-warning",
    text: "text-warning",
    accent: "border-l-warning",
  },
  breach: {
    icon: AlertTriangle,
    className: "bg-destructive/10 text-destructive",
    text: "text-destructive",
    accent: "border-l-destructive",
  },
  done: {
    icon: CheckCircle2,
    className: "text-success",
    text: "text-success",
    accent: "border-l-success",
  },
  muted: {
    icon: XCircle,
    className: "text-muted-foreground",
    text: "text-muted-foreground",
    accent: "border-l-border",
  },
};

export type StatusTarget = "ASSIGNED" | "IN_PROGRESS" | "RESOLVED" | "REOPENED";

/**
 * Status moves the signed-in staff member can make from a complaint's current status — the
 * workflow's transitions (CLOSED is the system's job) they are allowed to make (Start working /
 * Resolve need canChangeStatus within their block), plus the reopen override when the Admin holds
 * that permission. Assigning a warden is not listed here: it has its own action
 * (canAssignComplaintWarden), which also covers reassigning an Assigned / In progress complaint.
 */
export function useStatusTargets(
  complaint: PropertyComplaint,
  permissions: ComplaintsPermissions,
): StatusTarget[] {
  const canOverrideQ = useCanOverrideReopen(complaint, permissions.canReopenOverride);
  const canMove = canChangeComplaintStatus(permissions, complaint);
  const { canReopenOverride } = permissions;
  return useMemo(() => {
    const next = (COMPLAINT_STATUS_TRANSITIONS[complaint.status as ComplaintStatus] ?? []).filter(
      (s): s is StatusTarget => (s === "IN_PROGRESS" || s === "RESOLVED") && canMove,
    );
    const canReopen =
      canReopenOverride &&
      (complaint.status === "RESOLVED" || complaint.status === "CLOSED") &&
      canOverrideQ.data === true;
    return canReopen ? [...next, "REOPENED"] : next;
  }, [complaint.status, canOverrideQ.data, canMove, canReopenOverride]);
}

export const TARGET_LABEL: Record<StatusTarget, string> = {
  ASSIGNED: "Assign warden",
  IN_PROGRESS: "Start working",
  RESOLVED: "Resolve",
  REOPENED: "Reopen (override)",
};

/** Icon for each action (always shown with its label). */
export const TARGET_ICON: Record<StatusTarget, LucideIcon> = {
  ASSIGNED: UserPlus,
  IN_PROGRESS: PlayCircle,
  RESOLVED: CheckCircle2,
  REOPENED: RotateCcw,
};

/** "Assign warden", or "Reassign warden" when someone already has it. */
export function assignActionLabel(complaint: { assigned_to: string | null }): string {
  return complaint.assigned_to ? "Reassign warden" : "Assign warden";
}
