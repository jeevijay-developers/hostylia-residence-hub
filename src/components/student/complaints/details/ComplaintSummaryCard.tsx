import type { ReactNode } from "react";

import { IconTile, TonePill } from "@/components/student/ui";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { categoryVisual } from "../complaint-category";
import { complaintStatusMeta } from "../complaint-status";

/**
 * Decorative "bushes" along the bottom-right edge, drawn from overlapping
 * circles in primary tints (no raster asset, no colour literals). aria-hidden.
 */
const BUSH_CIRCLES = [
  "-bottom-8 right-28 h-14 w-14 bg-primary/10",
  "-bottom-7 right-16 h-16 w-16 bg-primary/15",
  "-bottom-10 right-4 h-24 w-24 bg-primary/20",
  "-bottom-6 -right-6 h-20 w-20 bg-primary/25",
  "-bottom-9 right-36 h-12 w-12 bg-primary/15",
] as const;

export function ComplaintSummaryCard({
  complaint,
  action,
}: {
  complaint: Pick<
    ComplaintWithRelations,
    "complaint_number" | "title" | "status" | "category_name"
  >;
  /** Optional trailing control (e.g. the "More actions" menu) beside the status pill. */
  action?: ReactNode;
}) {
  const category = categoryVisual(complaint.category_name);
  const status = complaintStatusMeta(complaint.status);
  const number = complaint.complaint_number?.trim() ?? "";

  return (
    <section
      aria-label="Complaint summary"
      className="relative overflow-hidden rounded-3xl border border-primary/20 bg-primary/5 p-5 sm:p-6"
    >
      <span aria-hidden="true" className="pointer-events-none absolute inset-0">
        {BUSH_CIRCLES.map((c) => (
          <span key={c} className={cn("absolute hidden rounded-full min-[360px]:block", c)} />
        ))}
      </span>

      <div className="relative flex items-start gap-4">
        <IconTile
          icon={category.icon}
          tone={category.tone}
          size="lg"
          shape="circle"
          className="shadow-sm ring-4 ring-card"
        />
        <span aria-hidden="true" className="w-px self-stretch bg-primary/20" />
        <div className="min-w-0 flex-1 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            {number ? (
              <p className="pt-0.5 text-sm font-medium text-muted-foreground tabular-nums">
                <span className="sr-only">Complaint number </span>
                {number}
              </p>
            ) : (
              <p className="pt-0.5 text-sm font-medium text-muted-foreground">Number pending</p>
            )}
            <div className="flex shrink-0 items-center gap-2">
              <TonePill tone={status.tone} icon={status.icon} size="md">
                <span className="sr-only">Status: </span>
                {status.label}
              </TonePill>
              {action}
            </div>
          </div>
          <h2 className="mt-1.5 break-words font-display text-lg font-bold tracking-tight text-foreground sm:text-xl">
            {complaint.title}
          </h2>
          {complaint.category_name ? (
            <p className="mt-1 text-sm text-muted-foreground">{complaint.category_name}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
