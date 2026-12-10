import { CircleAlert, RotateCw } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { DAY_STATUS_ORDER } from "@/lib/attendance-day";
import { TODAY_STATUS_META, type TodayStatus } from "@/lib/property-attendance";
import { cn, toneClasses, toneTextClasses } from "@/lib/utils";

const SHORT_LABEL: Record<TodayStatus, string> = {
  PRESENT: "Present",
  ABSENT: "Absent",
  ON_LEAVE: "Leave",
  LATE: "Late",
  OUT_PASS: "Out",
  NOT_MARKED: "Not marked",
};

/**
 * Compact day summary card for phones (opt-in via AttendanceWorkspace's
 * `mobileFirst`): how many students are marked for the selected day, a progress
 * bar, and one chip per status that doubles as the roster's status filter.
 * Status is always icon + label + count, never colour alone. Not sticky: it
 * scrolls with the page like any other card.
 */
export function AttendanceDaySummaryBar({
  dayLabel,
  isToday,
  students,
  counts,
  isLoading,
  isError,
  onRetry,
  activeStatus,
  onStatusChange,
  className,
}: {
  dayLabel: string;
  isToday: boolean;
  students: number;
  counts: Record<TodayStatus, number> | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  /** The roster's current status filter ("ALL" or a TodayStatus). */
  activeStatus: string;
  /** Pressing the active chip again clears the filter (passes "ALL"). */
  onStatusChange: (status: string) => void;
  className?: string;
}) {
  const marked = counts ? students - counts.NOT_MARKED : 0;
  const pct = students > 0 ? Math.round((marked / students) * 100) : 0;

  return (
    <section
      aria-label={`Attendance summary for ${dayLabel}`}
      className={cn(
        "rounded-2xl border border-border/70 bg-card p-3 shadow-card-ambient",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-semibold text-foreground">
          {isToday ? "Today" : dayLabel}
        </p>
        {isLoading ? (
          <Skeleton className="h-4 w-28" />
        ) : isError ? (
          <button
            type="button"
            onClick={onRetry}
            className="-my-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Couldn&apos;t load · Retry
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
            <span className="font-semibold text-foreground">{marked.toLocaleString("en-IN")}</span>{" "}
            of {students.toLocaleString("en-IN")} marked
          </p>
        )}
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted dark:bg-border"
        role="progressbar"
        aria-label="Students marked"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={isLoading || isError ? undefined : pct}
      >
        <div
          className="h-full rounded-full bg-success transition-[width] duration-300"
          style={{ width: `${isLoading || isError ? 0 : pct}%` }}
        />
      </div>

      <div
        className="-mx-1 mt-2.5 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        role="group"
        aria-label="Filter the roster by status"
      >
        {DAY_STATUS_ORDER.map((status) => {
          const meta = TODAY_STATUS_META[status];
          const Icon = meta.icon;
          const isOn = activeStatus === status;
          const n = counts?.[status];
          return (
            <button
              key={status}
              type="button"
              aria-pressed={isOn}
              disabled={isLoading}
              onClick={() => onStatusChange(isOn ? "ALL" : status)}
              className={cn(
                "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                isOn
                  ? cn("border-current", toneClasses[meta.tone])
                  : "border-border/70 bg-background text-foreground hover:bg-muted",
              )}
            >
              <Icon
                className={cn("h-3.5 w-3.5", !isOn && toneTextClasses[meta.tone])}
                aria-hidden="true"
              />
              {SHORT_LABEL[status]}
              <span className="font-semibold tabular-nums">
                {n === undefined || isError ? "—" : n.toLocaleString("en-IN")}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
