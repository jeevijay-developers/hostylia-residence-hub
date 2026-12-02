import { Link } from "@tanstack/react-router";
import { Calendar, ChevronRight, EyeOff } from "lucide-react";

import {
  IconTile,
  TonePill,
  softCardClasses,
  toneTextClasses,
  type StudentTone,
} from "@/components/student/ui";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { categoryVisual } from "./complaint-category";
import { complaintReference, formatShortDateTime } from "./complaint-format";
import { complaintPriorityMeta } from "./complaint-priority";
import { complaintStatusMeta } from "./complaint-status";

/** Solid left accent bar per status tone (decorative; the pill carries the status text + icon). */
const ACCENT_BAR: Record<StudentTone, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  violet: "bg-neutral-accent",
  muted: "bg-muted-foreground/40",
};

export type ComplaintRowData = Pick<
  ComplaintWithRelations,
  | "id"
  | "complaint_number"
  | "title"
  | "category_name"
  | "priority"
  | "status"
  | "created_at"
  | "is_anonymous"
>;

/**
 * One complaint list row (Complaints home "recent" list + My Complaints).
 * Renders an <li> — wrap rows in a <ul>. The whole row links to the details
 * page. Number and title wrap rather than truncate; meta items wrap as a group.
 */
export function ComplaintRow({
  complaint,
  className,
}: {
  complaint: ComplaintRowData;
  className?: string;
}) {
  const status = complaintStatusMeta(complaint.status);
  const priority = complaintPriorityMeta(complaint.priority);
  const category = categoryVisual(complaint.category_name);
  const CategoryIcon = category.icon;
  const PriorityIcon = priority.icon;

  return (
    <li className={className}>
      <Link
        to="/student/complaints/$id"
        params={{ id: complaint.id }}
        className={cn(
          softCardClasses,
          "relative flex items-center gap-3 overflow-hidden p-4 pl-5 transition-colors hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-4",
        )}
      >
        <span
          aria-hidden="true"
          className={cn("absolute inset-y-0 left-0 w-1", ACCENT_BAR[status.tone])}
        />
        <IconTile icon={category.icon} tone={category.tone} size="md" className="rounded-2xl" />

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <div className="min-w-0">
              <p className="break-words text-xs font-medium text-muted-foreground tabular-nums">
                <span className="sr-only">Complaint number </span>
                {complaintReference(complaint)}
              </p>
              <p className="break-words font-display text-base font-semibold leading-snug text-foreground">
                {complaint.title}
              </p>
            </div>
            <TonePill tone={status.tone} icon={status.icon} className="shrink-0">
              <span className="sr-only">Status: </span>
              {status.label}
            </TonePill>
          </div>

          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:text-sm">
            <li className="flex min-w-0 items-center gap-1.5">
              <CategoryIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Category: </span>
              <span className="break-words">{complaint.category_name ?? "Uncategorised"}</span>
            </li>
            <li className="flex items-center gap-1.5">
              <PriorityIcon
                className={cn("h-3.5 w-3.5 shrink-0", toneTextClasses[priority.tone])}
                aria-hidden="true"
              />
              <span className="sr-only">Priority: </span>
              {priority.label}
            </li>
            <li className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only">Raised on </span>
              {formatShortDateTime(complaint.created_at)}
            </li>
            {complaint.is_anonymous ? (
              <li className="flex items-center gap-1.5">
                <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Anonymous
              </li>
            ) : null}
          </ul>
        </div>

        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}
