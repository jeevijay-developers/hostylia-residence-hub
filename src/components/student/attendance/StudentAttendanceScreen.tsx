import { useMemo } from "react";

import { LeaveRequestsPanel } from "@/components/attendance/LeaveRequestsPanel";
import { AttendanceDayList } from "@/components/parent/attendance/AttendanceDayList";
import { AttendanceMonthPicker } from "@/components/parent/attendance/AttendanceMonthPicker";
import {
  AttendanceSummaryHero,
  type AttendanceSummaryState,
} from "@/components/parent/attendance/AttendanceSummaryHero";
import { formatMonthLabel, monthBounds } from "@/components/parent/attendance/attendance-format";
import {
  useAttendanceMonthRecords,
  useAttendanceMonthSummary,
} from "@/components/parent/attendance/queries";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { ExportButton } from "@/components/reports/ExportButton";
import { SectionTitle } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import type { CsvColumn } from "@/lib/csv";
import { cn } from "@/lib/utils";

interface DailyCsvRow extends Record<string, unknown> {
  attendance_date: string;
  session: string;
  status: string;
  notes: string | null;
}

// Same columns as the previous student Monthly Attendance Report export.
const DAILY_CSV: CsvColumn<DailyCsvRow>[] = [
  { key: "attendance_date", label: "Date" },
  { key: "session", label: "Session" },
  { key: "status", label: "Status" },
  { key: "notes", label: "Notes", format: (v) => (v ? String(v) : "") },
];

/**
 * Student Attendance (/student/attendance), built from the same pieces as the
 * parent Attendance screen: a month stepper (never past the current month)
 * with CSV/PDF export of that month, the month summary (v_attendance_monthly_summary,
 * multi-row safe), the day-by-day list, and the leave form + the student's
 * leave requests for the selected month (the current month also lists upcoming
 * leave, so a request just submitted for a later date stays visible).
 *
 * Desktop (`lg`): picker across the top; day-by-day history in the main column,
 * summary and leave in the side column. Phones: picker, summary, history, leave.
 */
export function StudentAttendanceScreen({
  studentId,
  month,
  maxMonth,
  onMonthChange,
}: {
  studentId: string;
  /** "YYYY-MM", already clamped to `maxMonth`. */
  month: string;
  maxMonth: string;
  onMonthChange: (month: string) => void;
}) {
  const summaryQ = useAttendanceMonthSummary(studentId, month);
  const recordsQ = useAttendanceMonthRecords(studentId, month);

  const csvRows = useMemo<DailyCsvRow[]>(
    () =>
      (recordsQ.data ?? []).map((r) => ({
        attendance_date: r.attendance_date,
        session: r.session,
        status: r.status,
        notes: r.notes,
      })),
    [recordsQ.data],
  );

  const summaryState: AttendanceSummaryState = summaryQ.isLoading
    ? { kind: "loading" }
    : summaryQ.isError
      ? { kind: "error", onRetry: () => void summaryQ.refetch() }
      : { kind: "ready", summary: summaryQ.data ?? null };

  const { start, end } = monthBounds(month);
  const monthLabel = formatMonthLabel(month);
  const isCurrentMonth = month >= maxMonth;

  return (
    <div className="space-y-5">
      <AttendanceMonthPicker
        month={month}
        maxMonth={maxMonth}
        onChange={onMonthChange}
        trailing={
          <ExportButton
            filename={`attendance-${start}`}
            title={`Attendance — ${monthLabel}`}
            rows={csvRows}
            columns={DAILY_CSV}
            disabled={recordsQ.isLoading}
            className="min-h-10 rounded-full"
          />
        }
      />

      <div className={cn(parentSplitClasses, "gap-6")}>
        <div className={parentColumnClasses.side}>
          <div className="order-1 lg:order-none">
            <AttendanceSummaryHero month={month} state={summaryState} />
          </div>
          <div className="order-2 lg:order-none">
            <LeaveRequestsPanel
              studentId={studentId}
              period={
                isCurrentMonth
                  ? { from: start, label: `${monthLabel} & upcoming` }
                  : { from: start, to: end, label: monthLabel }
              }
            />
          </div>
        </div>
        <div className={parentColumnClasses.main}>
          <section
            aria-labelledby="student-attendance-history-heading"
            className="order-3 space-y-3 lg:order-none"
          >
            <SectionTitle id="student-attendance-history-heading" title="Day-by-day" />
            <AttendanceDayList
              records={recordsQ.data ?? []}
              isLoading={recordsQ.isLoading}
              isError={recordsQ.isError}
              onRetry={() => void recordsQ.refetch()}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

/** Same two-column shape as StudentAttendanceScreen, for the route's loading state. */
export function StudentAttendanceSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <span className="sr-only" role="status">
        Loading your attendance…
      </span>
      <Skeleton className="h-[52px] w-full rounded-2xl" />
      <div className={cn(parentSplitClasses, "gap-6")}>
        <div className={parentColumnClasses.side}>
          <Skeleton className="h-40 w-full rounded-3xl" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[68px] rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-80 w-full rounded-2xl" />
        </div>
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-96 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
