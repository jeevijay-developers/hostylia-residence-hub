import { Signal, SignalHigh, SignalLow, SignalMedium, type LucideIcon } from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import { complaintPriorityEnum, type ComplaintPriority } from "@/schemas/complaint";

export interface ComplaintPriorityMeta {
  /** Friendly label ("High") — never the raw enum. */
  label: string;
  tone: StudentTone;
  /** Signal-bars icon; always render with the label (priority is icon + text). */
  icon: LucideIcon;
  /** Short helper line for the priority picker. */
  hint: string;
}

export const COMPLAINT_PRIORITY_META: Record<ComplaintPriority, ComplaintPriorityMeta> = {
  LOW: { label: "Low", tone: "muted", icon: SignalLow, hint: "Can wait a few days" },
  MEDIUM: { label: "Medium", tone: "info", icon: SignalMedium, hint: "Needs attention soon" },
  HIGH: { label: "High", tone: "warning", icon: SignalHigh, hint: "Affecting daily life" },
  URGENT: { label: "Urgent", tone: "danger", icon: Signal, hint: "Safety risk or emergency" },
};

/** Priorities in ascending order (for pickers). */
export const COMPLAINT_PRIORITIES: readonly ComplaintPriority[] = complaintPriorityEnum.options;

export function complaintPriorityMeta(priority: string): ComplaintPriorityMeta {
  if (priority in COMPLAINT_PRIORITY_META) {
    return COMPLAINT_PRIORITY_META[priority as ComplaintPriority];
  }
  const words = priority.toLowerCase().replace(/_/g, " ");
  return {
    label: words.charAt(0).toUpperCase() + words.slice(1),
    tone: "muted",
    icon: SignalMedium,
    hint: "",
  };
}
