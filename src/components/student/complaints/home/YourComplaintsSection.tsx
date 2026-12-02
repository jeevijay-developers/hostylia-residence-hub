import { useMemo, type RefObject } from "react";
import { AlertCircle, MessageSquareText, Plus, RotateCw } from "lucide-react";

import {
  SectionTitle,
  SegmentedTabs,
  softCardClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ComplaintRow } from "../ComplaintRow";
import {
  countComplaintsByFilter,
  matchesComplaintFilter,
  type ComplaintFilter,
} from "../complaint-status";
import { useMyComplaints } from "../queries";
import type { StudentSelf } from "../create-complaint";

/** Most recent rows shown here; the full list lives on /student/complaints/my. */
const RECENT_LIMIT = 5;

/**
 * Home tabs. Cancelled complaints have no tab of their own here (the mockup has
 * four): they are counted in and listed under "All", and My Complaints has a
 * dedicated Cancelled filter.
 */
export type HomeComplaintFilter = Exclude<ComplaintFilter, "cancelled">;

const TAB_LABELS: ReadonlyArray<{ value: HomeComplaintFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
];

export interface YourComplaintsSectionProps {
  student: StudentSelf;
  filter: HomeComplaintFilter;
  onFilterChange: (filter: HomeComplaintFilter) => void;
  /** Shown in the empty state when the student can raise complaints. */
  onRaiseComplaint?: () => void;
  /** Lets the page scroll here (quick action, after a submit). */
  sectionRef?: RefObject<HTMLElement | null>;
}

/** "Your Complaints": status tabs with counts + the 5 most recent matching rows. */
export function YourComplaintsSection({
  student,
  filter,
  onFilterChange,
  onRaiseComplaint,
  sectionRef,
}: YourComplaintsSectionProps) {
  const complaintsQ = useMyComplaints(student.id, student.property_id);
  const complaints = useMemo(() => complaintsQ.data ?? [], [complaintsQ.data]);
  const filtered = useMemo(
    () => complaints.filter((c) => matchesComplaintFilter(c.status, filter)),
    [complaints, filter],
  );
  const visible = filtered.slice(0, RECENT_LIMIT);
  const hasMore = filtered.length > RECENT_LIMIT;

  const counts = complaintsQ.isSuccess ? countComplaintsByFilter(complaints) : null;
  const tabs: ReadonlyArray<SegmentedTabItem<HomeComplaintFilter>> = TAB_LABELS.map((t) => ({
    ...t,
    count: counts?.[t.value],
  }));

  return (
    <section
      ref={sectionRef}
      aria-labelledby="complaints-home-list-heading"
      // Programmatic focus target after a submit (not in the tab order).
      tabIndex={-1}
      className="scroll-mt-4 space-y-3 focus:outline-none"
    >
      <SectionTitle
        id="complaints-home-list-heading"
        title="Your Complaints"
        hasAccent={false}
        action={hasMore ? { label: "View all", to: "/student/complaints/my" } : undefined}
      />
      <SegmentedTabs
        value={filter}
        onValueChange={onFilterChange}
        items={tabs}
        label="Filter your complaints by status"
        countsFrom="sm"
      />

      {complaintsQ.isLoading ? (
        <ul className="space-y-3" aria-busy="true" aria-label="Loading complaints">
          {Array.from({ length: 3 }).map((_, i) => (
            <li key={i}>
              <Skeleton className="h-[112px] w-full rounded-2xl" />
            </li>
          ))}
        </ul>
      ) : complaintsQ.isError ? (
        <div
          role="alert"
          className={cn(
            softCardClasses,
            "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
          )}
        >
          <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
          <p>We couldn&apos;t load your complaints.</p>
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => void complaintsQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div
          className={cn(
            softCardClasses,
            "flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground",
          )}
        >
          <MessageSquareText className="h-6 w-6 text-primary" aria-hidden="true" />
          <p>
            {complaints.length === 0
              ? "You haven't raised any complaints yet."
              : "No complaints with this status."}
          </p>
          {complaints.length === 0 && onRaiseComplaint ? (
            <Button
              type="button"
              variant="outline"
              className="mt-1 min-h-10"
              onClick={onRaiseComplaint}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Raise a complaint
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <ul className="space-y-3">
            {visible.map((c) => (
              <ComplaintRow key={c.id} complaint={c} />
            ))}
          </ul>
          {hasMore ? (
            <p className="text-center text-xs text-muted-foreground">
              {`Showing the ${RECENT_LIMIT} most recent of ${filtered.length.toLocaleString("en-IN")}.`}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
