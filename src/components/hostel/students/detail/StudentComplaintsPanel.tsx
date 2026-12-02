import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleDot, MessageSquareWarning, TimerOff } from "lucide-react";

import { PRIORITY_META, STATUS_META } from "@/components/hostel/complaints/complaint-display";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate } from "@/lib/ist";
import { COMPLAINT_LIST_LIMIT, type useStudentComplaints } from "@/lib/student-detail";
import { studentComplaintLink, type StudentDetailArea } from "@/lib/student-detail-access";

import { titleCase } from "./student-detail-display";
import { DetailEmpty, DetailPill, DetailSectionError } from "./StudentDetailUi";

/**
 * Complaints the student raised under their name (anonymous ones are never
 * listed here — see useStudentComplaints). Each row opens the complaint on the
 * area's Complaints page.
 */
export function StudentComplaintsPanel({
  area,
  complaintsQ,
  onNavigateToProperty,
}: {
  area: StudentDetailArea;
  complaintsQ: ReturnType<typeof useStudentComplaints>;
  onNavigateToProperty?: () => void;
}) {
  if (complaintsQ.isLoading) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading complaints">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (complaintsQ.isError || !complaintsQ.data) {
    return (
      <DetailSectionError
        message="We couldn't load complaints."
        onRetry={() => void complaintsQ.refetch()}
      />
    );
  }
  const { rows, total } = complaintsQ.data;
  if (rows.length === 0) {
    return (
      <DetailEmpty
        icon={MessageSquareWarning}
        title="No complaints"
        description="Complaints this student raises under their name will show up here."
      />
    );
  }

  return (
    <div className="space-y-2">
      <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
        {rows.map((c) => {
          const status = STATUS_META[c.status] ?? {
            label: titleCase(c.status) ?? c.status,
            icon: CircleDot,
            className: "bg-muted text-muted-foreground",
          };
          const priority = PRIORITY_META[c.priority];
          return (
            <li key={c.id}>
              <Link
                {...studentComplaintLink(area, c.id)}
                onClick={onNavigateToProperty}
                className="flex items-center gap-3 p-3 transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{c.title}</span>
                    <DetailPill
                      icon={status.icon}
                      label={status.label}
                      className={status.className}
                    />
                    {priority ? (
                      <DetailPill
                        icon={priority.icon}
                        label={priority.label}
                        className={priority.className}
                      />
                    ) : null}
                    {c.sla_breached_at && !c.resolved_at ? (
                      <DetailPill
                        icon={TimerOff}
                        label="SLA breached"
                        className="bg-destructive/10 text-destructive"
                      />
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {[
                      c.complaint_number,
                      c.category_name,
                      `Raised ${formatIstDate(c.created_at)}`,
                      c.resolved_at ? `Resolved ${formatIstDate(c.resolved_at)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </li>
          );
        })}
      </ul>
      {total > rows.length ? (
        <p className="text-xs text-muted-foreground">
          Showing the latest {COMPLAINT_LIST_LIMIT} of {total} complaints.
        </p>
      ) : null}
    </div>
  );
}
