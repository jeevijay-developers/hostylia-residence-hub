import { useMemo, useState } from "react";
import { CalendarCheck, CircleCheck, CircleDashed, Clock, TriangleAlert } from "lucide-react";

import { MonthPicker } from "@/components/attendance/workspace/AttendancePageHeader";
import { ExportButton } from "@/components/reports/ExportButton";
import { ReportCard } from "@/components/reports/ReportSection";
import { ReportTable, type Column } from "@/components/reports/ReportTable";
import type { CsvColumn } from "@/lib/csv";
import {
  DESIGNATION_LABEL,
  monthEnd,
  useStaffMonthAttendance,
  type RosterStaff,
} from "@/lib/property-staff";
import { cn } from "@/lib/utils";
import { DesignationChip, StaffAvatar } from "./staff-display";
import { fmtStaffDate } from "./staff-meta";

interface RegisterRow extends Record<string, unknown> {
  id: string;
  full_name: string;
  designation: RosterStaff["designation"];
  role: string;
  present: number;
  absent: number;
  leave: number;
  marked: number;
  /** Present ÷ (present + absent) — leave days don't count against anyone. */
  present_pct: number | null;
}

function PresentPct({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  const tone =
    pct >= 90
      ? { icon: CircleCheck, className: "bg-success/10 text-success" }
      : pct >= 75
        ? { icon: CircleDashed, className: "bg-info/10 text-info" }
        : pct >= 50
          ? { icon: Clock, className: "bg-warning/10 text-warning" }
          : { icon: TriangleAlert, className: "bg-destructive/10 text-destructive" };
  const Icon = tone.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        tone.className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {pct}%
    </span>
  );
}

const columns: Column<RegisterRow>[] = [
  {
    key: "full_name",
    header: "Staff member",
    sortable: true,
    render: (r) => (
      <span className="flex items-center gap-2.5">
        <StaffAvatar id={r.id} name={r.full_name} />
        <span className="font-medium text-foreground">{r.full_name}</span>
      </span>
    ),
  },
  {
    key: "role",
    header: "Role",
    sortable: true,
    render: (r) => <DesignationChip designation={r.designation} />,
  },
  { key: "present", header: "Present", align: "right", sortable: true },
  { key: "absent", header: "Absent", align: "right", sortable: true },
  { key: "leave", header: "On leave", align: "right", sortable: true },
  { key: "marked", header: "Marked days", align: "right", sortable: true },
  {
    key: "present_pct",
    header: "Present %",
    align: "right",
    sortable: true,
    render: (r) => <PresentPct pct={r.present_pct} />,
  },
];

const csvColumns: CsvColumn<RegisterRow>[] = [
  { key: "full_name", label: "Staff member" },
  { key: "role", label: "Role" },
  { key: "present", label: "Present" },
  { key: "absent", label: "Absent" },
  { key: "leave", label: "On leave" },
  { key: "marked", label: "Marked days" },
  { key: "present_pct", label: "Present %", format: (v) => (v === null ? "" : `${String(v)}%`) },
];

/**
 * Month-by-month attendance register for the property's staff: one row per person with their
 * present / absent / leave days, counted up to today. Deactivated staff are listed only for a
 * month in which they were marked.
 */
export function StaffAttendanceRegister({
  propertyId,
  staff,
  today,
  isRosterLoading,
}: {
  propertyId: string;
  staff: RosterStaff[];
  today: string;
  isRosterLoading: boolean;
}) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const countsQ = useStaffMonthAttendance(propertyId, month, today);
  const last = monthEnd(`${month}-01`);
  const shownTo = last < today ? last : today;

  const rows = useMemo<RegisterRow[]>(() => {
    const counts = countsQ.data;
    if (!counts) return [];
    return staff
      .filter((s) => s.status !== "INACTIVE" || counts.has(s.id))
      .map((s) => {
        const c = counts.get(s.id) ?? { present: 0, absent: 0, leave: 0 };
        const working = c.present + c.absent;
        return {
          id: s.id,
          full_name: s.full_name,
          designation: s.designation,
          role: DESIGNATION_LABEL[s.designation],
          present: c.present,
          absent: c.absent,
          leave: c.leave,
          marked: c.present + c.absent + c.leave,
          present_pct: working > 0 ? Math.round((c.present * 100) / working) : null,
        };
      });
  }, [countsQ.data, staff]);

  return (
    <ReportCard
      icon={CalendarCheck}
      title="Attendance register"
      description={`${fmtStaffDate(`${month}-01`)} – ${fmtStaffDate(shownTo)} · present % counts working days only`}
      actions={
        <>
          <MonthPicker value={month} maxMonth={today.slice(0, 7)} onChange={setMonth} />
          <ExportButton
            filename={`staff-attendance-${month}`}
            title={`Staff attendance — ${month}`}
            rows={rows}
            columns={csvColumns}
            className="h-10 rounded-xl"
          />
        </>
      }
    >
      <ReportTable
        bare
        rows={rows}
        columns={columns}
        pageSize={10}
        isLoading={countsQ.isLoading || isRosterLoading}
        isError={countsQ.isError}
        onRetry={() => countsQ.refetch()}
        rowKey={(r) => r.id}
        empty="No staff on the roster yet."
      />
    </ReportCard>
  );
}
