import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import {
  ParentPermissionNotice,
  parentColumnClasses,
  parentSplitClasses,
} from "@/components/parent/ui";
import { ExportButton } from "@/components/reports/ExportButton";
import { SectionTitle } from "@/components/student/ui";
import type { CsvColumn } from "@/lib/csv";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { AttendanceDayList } from "./AttendanceDayList";
import { AttendanceMonthPicker } from "./AttendanceMonthPicker";
import { AttendanceSummaryHero, type AttendanceSummaryState } from "./AttendanceSummaryHero";
import { GateActivityList } from "./GateActivityList";
import { formatMonthLabel, monthBounds } from "./attendance-format";
import { useAttendanceMonthRecords, useAttendanceMonthSummary } from "./queries";

interface DailyCsvRow extends Record<string, unknown> {
  attendance_date: string;
  session: string;
  status: string;
  notes: string | null;
}

// Same columns as the previous parent Monthly Attendance Report export.
const DAILY_CSV: CsvColumn<DailyCsvRow>[] = [
  { key: "attendance_date", label: "Date" },
  { key: "session", label: "Session" },
  { key: "status", label: "Status" },
  { key: "notes", label: "Notes", format: (v) => (v ? String(v) : "") },
];

/**
 * Parent Attendance screen for the selected child. Sections are gated
 * independently, exactly as before: the monthly summary + day-by-day history
 * need `can_view_attendance` (otherwise a "not enabled" notice), the gate
 * activity list needs `can_view_gate_events` (otherwise omitted).
 *
 * Desktop (`lg`): the month picker spans the top; the day-by-day history fills
 * the main column, the month summary and gate activity sit in the side column.
 * Phones keep picker, summary, history, gate activity (via `order-*`).
 */
export function ParentAttendanceScreen({
  child,
  month,
  maxMonth,
  onMonthChange,
}: {
  child: ParentChild;
  month: string;
  maxMonth: string;
  onMonthChange: (month: string) => void;
}) {
  const { t } = useTranslation();

  const gateActivity = child.can_view_gate_events ? (
    <section aria-labelledby="parent-gate-activity-heading" className="space-y-3">
      <SectionTitle id="parent-gate-activity-heading" title={t("parent.gateHistory.title")} />
      <GateActivityList studentId={child.student_id} />
    </section>
  ) : null;

  if (!child.can_view_attendance) {
    return (
      <div className="space-y-6">
        <ParentPermissionNotice />
        {gateActivity ? <div className="lg:max-w-3xl">{gateActivity}</div> : null}
      </div>
    );
  }

  return (
    <AttendanceMonthSection
      studentId={child.student_id}
      month={month}
      maxMonth={maxMonth}
      onMonthChange={onMonthChange}
      gateActivity={gateActivity}
    />
  );
}

function AttendanceMonthSection({
  studentId,
  month,
  maxMonth,
  onMonthChange,
  gateActivity,
}: {
  studentId: string;
  month: string;
  maxMonth: string;
  onMonthChange: (month: string) => void;
  /** Gate activity section (null when the guardian may not see gate events). */
  gateActivity: ReactNode;
}) {
  const { t } = useTranslation();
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

  const { start } = monthBounds(month);

  return (
    <div className="space-y-5">
      <AttendanceMonthPicker
        month={month}
        maxMonth={maxMonth}
        onChange={onMonthChange}
        trailing={
          <ExportButton
            filename={`attendance-${start}`}
            title={`Attendance — ${formatMonthLabel(month)}`}
            rows={csvRows}
            columns={DAILY_CSV}
            className="min-h-10 rounded-full"
          />
        }
      />

      <div className={cn(parentSplitClasses, "gap-6")}>
        <div className={parentColumnClasses.side}>
          <div className="order-1 lg:order-none">
            <AttendanceSummaryHero month={month} state={summaryState} />
          </div>
          {gateActivity ? <div className="order-3 lg:order-none">{gateActivity}</div> : null}
        </div>
        <div className={parentColumnClasses.main}>
          <section
            aria-labelledby="parent-attendance-history-heading"
            className="order-2 space-y-3 lg:order-none"
          >
            <SectionTitle
              id="parent-attendance-history-heading"
              title={t("parent.attendance.historyTitle")}
            />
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
