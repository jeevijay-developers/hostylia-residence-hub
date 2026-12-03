import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ParentPermissionNotice } from "@/components/parent/ui";
import { ExportButton } from "@/components/reports/ExportButton";
import { SectionTitle } from "@/components/student/ui";
import type { CsvColumn } from "@/lib/csv";
import type { ParentChild } from "@/lib/parent";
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

  return (
    <div className="space-y-6">
      {child.can_view_attendance ? (
        <AttendanceMonthSection
          studentId={child.student_id}
          month={month}
          maxMonth={maxMonth}
          onMonthChange={onMonthChange}
        />
      ) : (
        <ParentPermissionNotice />
      )}

      {child.can_view_gate_events ? (
        <section aria-labelledby="parent-gate-activity-heading" className="space-y-3">
          <SectionTitle id="parent-gate-activity-heading" title={t("parent.gateHistory.title")} />
          <GateActivityList studentId={child.student_id} />
        </section>
      ) : null}
    </div>
  );
}

function AttendanceMonthSection({
  studentId,
  month,
  maxMonth,
  onMonthChange,
}: {
  studentId: string;
  month: string;
  maxMonth: string;
  onMonthChange: (month: string) => void;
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

      <AttendanceSummaryHero month={month} state={summaryState} />

      <section aria-labelledby="parent-attendance-history-heading" className="space-y-3">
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
  );
}
