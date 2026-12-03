import { forwardRef } from "react";
import { Calendar, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { categoryVisual } from "@/components/student/complaints/complaint-category";
import {
  complaintReference,
  formatShortDateTime,
} from "@/components/student/complaints/complaint-format";
import {
  IconTile,
  TonePill,
  softCardClasses,
  toneTextClasses,
  type StudentTone,
} from "@/components/student/ui";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { parentComplaintPriority, parentComplaintStatus } from "./complaint-labels";

/** Solid left accent bar per status tone (decorative; the pill carries status text + icon). */
const ACCENT_BAR: Record<StudentTone, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  violet: "bg-neutral-accent",
  muted: "bg-muted-foreground/40",
};

/**
 * One complaint in the parent list — same look as the student ComplaintRow,
 * but a button that opens the details sheet (parents have no details route).
 * `isHighlighted` outlines the complaint a notification pointed at.
 */
export const ParentComplaintRow = forwardRef<
  HTMLButtonElement,
  {
    complaint: ComplaintWithRelations;
    isHighlighted?: boolean;
    onOpen: () => void;
  }
>(function ParentComplaintRow({ complaint, isHighlighted = false, onOpen }, ref) {
  const { t } = useTranslation();
  const status = parentComplaintStatus(t, complaint.status);
  const priority = parentComplaintPriority(t, complaint.priority);
  const category = categoryVisual(complaint.category_name);
  const CategoryIcon = category.icon;
  const PriorityIcon = priority.icon;

  return (
    <li>
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className={cn(
          softCardClasses,
          "relative flex w-full items-center gap-3 overflow-hidden p-4 pl-5 text-left transition-colors hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-4",
          isHighlighted && "ring-2 ring-primary/40",
        )}
      >
        <span
          aria-hidden="true"
          className={cn("absolute inset-y-0 left-0 w-1", ACCENT_BAR[status.tone])}
        />
        <IconTile icon={category.icon} tone={category.tone} size="md" className="rounded-2xl" />

        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <span className="min-w-0">
              <span className="block break-words text-xs font-medium text-muted-foreground tabular-nums">
                <span className="sr-only">{t("parent.complaints.numberLabel")} </span>
                {complaintReference(complaint)}
              </span>
              <span className="block break-words font-display text-base font-semibold leading-snug text-foreground">
                {complaint.title}
              </span>
            </span>
            <TonePill tone={status.tone} icon={status.icon} className="shrink-0">
              <span className="sr-only">{t("parent.complaints.statusLabel")}: </span>
              {status.label}
            </TonePill>
          </span>

          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:text-sm">
            <span className="flex min-w-0 items-center gap-1.5">
              <CategoryIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t("parent.complaints.categoryLabel")}: </span>
              <span className="break-words">
                {complaint.category_name ?? t("parent.complaints.uncategorised")}
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              <PriorityIcon
                className={cn("h-3.5 w-3.5 shrink-0", toneTextClasses[priority.tone])}
                aria-hidden="true"
              />
              <span className="sr-only">{t("parent.complaints.priorityLabel")}: </span>
              {priority.label}
            </span>
            <span className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">{t("parent.complaints.raisedLabel")}: </span>
              {formatShortDateTime(complaint.created_at)}
            </span>
          </span>
        </span>

        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
});
