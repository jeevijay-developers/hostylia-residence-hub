import type { TFunction } from "i18next";

import { complaintPriorityMeta } from "@/components/student/complaints/complaint-priority";
import {
  complaintStatusMeta,
  type ComplaintFilter,
  type ComplaintStatusMeta,
} from "@/components/student/complaints/complaint-status";

/**
 * Parent wording on top of the student complaint meta modules: tone, icon and
 * filter group come from `complaintStatusMeta` / `complaintPriorityMeta`; the
 * labels are translated (parent.complaints.*) and phrased for a parent (the
 * student-facing "Needs your reply" becomes "Waiting for your child").
 */
const STATUS_KEYS: Record<string, string> = {
  OPEN: "open",
  ASSIGNED: "assigned",
  REOPENED: "reopened",
  IN_PROGRESS: "inProgress",
  WAITING_FOR_STUDENT: "waitingForStudent",
  RESOLVED: "resolved",
  CLOSED: "closed",
  CANCELLED: "cancelled",
};

const PRIORITY_KEYS: Record<string, string> = {
  LOW: "low",
  MEDIUM: "medium",
  HIGH: "high",
  URGENT: "urgent",
};

const FILTER_KEYS: Record<ComplaintFilter, string> = {
  all: "all",
  open: "open",
  in_progress: "inProgress",
  resolved: "resolved",
  cancelled: "cancelled",
};

export interface ParentComplaintStatus extends ComplaintStatusMeta {
  /** One line explaining the status to a parent (details sheet banner). */
  description: string;
}

export function parentComplaintStatus(t: TFunction, status: string): ParentComplaintStatus {
  const meta = complaintStatusMeta(status);
  const key = STATUS_KEYS[status];
  if (!key) return { ...meta, description: t("parent.complaints.statusBody.other") };
  return {
    ...meta,
    label: t(`parent.complaints.status.${key}`),
    description: t(`parent.complaints.statusBody.${key}`),
  };
}

export function parentComplaintPriority(t: TFunction, priority: string) {
  const meta = complaintPriorityMeta(priority);
  const key = PRIORITY_KEYS[priority];
  return key ? { ...meta, label: t(`parent.complaints.priority.${key}`) } : meta;
}

export function parentComplaintFilterLabel(t: TFunction, filter: ComplaintFilter): string {
  return t(`parent.complaints.filters.${FILTER_KEYS[filter]}`);
}
