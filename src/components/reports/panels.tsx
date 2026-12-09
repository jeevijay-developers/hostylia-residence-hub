import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  BedDouble,
  BedSingle,
  CalendarCheck,
  CircleCheck,
  CircleDashed,
  Clock,
  Gauge,
  ListChecks,
  MessageSquareWarning,
  Percent,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  UserX,
} from "lucide-react";

import { MonthPicker } from "@/components/attendance/workspace/AttendancePageHeader";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { OccupancyChart, SlaComplianceChart } from "@/components/reports/charts";
import { ExportButton } from "@/components/reports/ExportButton";
import { ReportCard } from "@/components/reports/ReportSection";
import { ReportTable, type Column } from "@/components/reports/ReportTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { CsvColumn } from "@/lib/csv";
import { propertyOccupancyTotal } from "@/lib/occupancy-total";
import { avatarTone, initials } from "@/lib/property-finance";
import {
  getAttendanceReport,
  getOccupancyReport,
  getSlaComplianceReport,
} from "@/lib/reports.functions";
import { cn } from "@/lib/utils";

const n = (v: number) => v.toLocaleString("en-IN");

/** Chart area with its own loading / error state (never an empty chart while loading). */
function ChartState({
  isLoading,
  isError,
  onRetry,
  isEmpty,
  emptyText,
  children,
}: {
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  isEmpty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  if (isLoading) return <Skeleton className="h-64 w-full rounded-xl" />;
  if (isError) {
    return (
      <div className="grid h-64 place-items-center text-center" role="alert">
        <div>
          <p className="text-sm text-muted-foreground">Couldn’t load this chart.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (isEmpty) {
    return (
      <p className="grid h-40 place-items-center text-center text-sm text-muted-foreground">
        {emptyText}
      </p>
    );
  }
  return <>{children}</>;
}

/* ----------------------- OCCUPANCY ----------------------- */

interface OccupancyRow extends Record<string, unknown> {
  block_id: string | null;
  block_name: string;
  total_beds: number;
  occupied_beds: number;
  vacant_beds: number;
  maintenance_beds: number;
  blocked_beds: number;
  occupancy_pct: number;
}

const occupancyCols: Column<OccupancyRow>[] = [
  { key: "block_name", header: "Block", sortable: true },
  { key: "total_beds", header: "Total", align: "right", sortable: true },
  { key: "occupied_beds", header: "Occupied", align: "right", sortable: true },
  { key: "vacant_beds", header: "Vacant", align: "right", sortable: true },
  { key: "maintenance_beds", header: "Maintenance", align: "right", sortable: true },
  { key: "blocked_beds", header: "Blocked", align: "right", sortable: true },
  {
    key: "occupancy_pct",
    header: "Occupancy %",
    align: "right",
    sortable: true,
    render: (r) => `${r.occupancy_pct}%`,
  },
];

const occupancyCsv: CsvColumn<OccupancyRow>[] = occupancyCols.map((c) => ({
  key: c.key,
  label: c.header,
}));

/** Occupancy accuracy per block: bed KPIs, the chart and the per-block table. */
export function OccupancyReportPanel({
  propertyId,
  showExport = true,
  showPropertyTotal = false,
  kpiGridClassName,
}: {
  propertyId: string;
  showExport?: boolean;
  /** Adds a "Property Total" summary row under the block rows (not another block; not in the chart). */
  showPropertyTotal?: boolean;
  /**
   * Extra classes merged onto the KPI grid (e.g. "grid-cols-2" for two-up tiles on phones).
   * Omitted = the original one-column phone layout (Admin / Warden, unchanged).
   */
  kpiGridClassName?: string;
}) {
  const fn = useServerFn(getOccupancyReport);
  const q = useQuery({
    queryKey: ["report-occupancy", propertyId],
    queryFn: () => fn({ data: { property_id: propertyId } }),
  });
  const rows = useMemo(() => (q.data ?? []) as OccupancyRow[], [q.data]);
  // Summed from the very rows shown below: every bed once (unassigned beds are the "(no block)" row).
  const totals = propertyOccupancyTotal(rows);
  const footer: OccupancyRow | undefined =
    showPropertyTotal && rows.length > 0
      ? { block_id: null, block_name: "Property Total", ...totals }
      : undefined;
  const kpi = { isLoading: q.isLoading, isError: q.isError, onRetry: () => q.refetch() };

  return (
    <div className="space-y-4">
      <div
        className={cn(
          "grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4",
          kpiGridClassName,
        )}
      >
        <FinanceKpiTile
          {...kpi}
          icon={BedDouble}
          label="Total beds"
          value={n(totals.total_beds)}
          caption="Every bed of the property"
        />
        <FinanceKpiTile
          {...kpi}
          icon={UserCheck}
          label="Occupied"
          value={n(totals.occupied_beds)}
          caption="Beds with a resident"
        />
        <FinanceKpiTile
          {...kpi}
          icon={BedSingle}
          label="Vacant"
          value={n(totals.vacant_beds)}
          caption={`${n(totals.maintenance_beds + totals.blocked_beds)} more under maintenance or blocked`}
        />
        <FinanceKpiTile
          {...kpi}
          icon={Percent}
          label="Occupancy"
          value={`${totals.occupancy_pct}%`}
          caption="Occupied of occupied + vacant beds"
        />
      </div>

      <ReportCard
        icon={Gauge}
        title="Occupancy by block"
        description="Occupied and vacant beds in each block"
      >
        <ChartState
          isLoading={q.isLoading}
          isError={q.isError}
          onRetry={() => q.refetch()}
          isEmpty={rows.length === 0}
          emptyText="No beds set up yet."
        >
          <OccupancyChart data={rows} />
        </ChartState>
      </ReportCard>

      <ReportCard
        icon={ListChecks}
        title="Occupancy accuracy"
        description="Bed counts per block, straight from the bed records"
        actions={
          showExport ? (
            <ExportButton
              filename="occupancy-report"
              title="Occupancy accuracy"
              rows={rows}
              columns={occupancyCsv}
              className="h-10 rounded-xl"
            />
          ) : null
        }
      >
        <ReportTable
          bare
          rows={rows}
          columns={occupancyCols}
          footer={footer}
          isLoading={q.isLoading}
          isError={q.isError}
          onRetry={() => q.refetch()}
          rowKey={(r) => r.block_id ?? "no-block"}
          empty="No beds set up yet."
        />
      </ReportCard>
    </div>
  );
}

/* ----------------------- SLA COMPLIANCE ----------------------- */

interface SlaRow extends Record<string, unknown> {
  category_name: string;
  warden_name: string;
  total_complaints: number;
  resolved_within_sla: number;
  breached: number;
  resolved_total: number;
  sla_compliance_pct: number | null;
}

const slaCols: Column<SlaRow>[] = [
  { key: "category_name", header: "Category", sortable: true },
  { key: "warden_name", header: "Warden", sortable: true },
  { key: "total_complaints", header: "Total", align: "right", sortable: true },
  { key: "resolved_within_sla", header: "Within SLA", align: "right", sortable: true },
  { key: "breached", header: "Breached", align: "right", sortable: true },
  {
    key: "sla_compliance_pct",
    header: "Compliance %",
    align: "right",
    sortable: true,
    render: (r) => (r.sla_compliance_pct === null ? "—" : `${r.sla_compliance_pct}%`),
  },
];

const slaCsv: CsvColumn<SlaRow>[] = slaCols.map((c) => ({ key: c.key, label: c.header }));

/** Complaint SLA compliance by category and warden. */
export function SlaComplianceReportPanel({
  propertyId,
  showExport = true,
}: {
  propertyId: string;
  showExport?: boolean;
}) {
  const fn = useServerFn(getSlaComplianceReport);
  const q = useQuery({
    queryKey: ["report-sla", propertyId],
    queryFn: () => fn({ data: { property_id: propertyId } }),
  });
  const rows = useMemo(() => (q.data ?? []) as SlaRow[], [q.data]);
  const sum = (pick: (r: SlaRow) => number) => rows.reduce((s, r) => s + (Number(pick(r)) || 0), 0);
  const total = sum((r) => r.total_complaints);
  const within = sum((r) => r.resolved_within_sla);
  const breached = sum((r) => r.breached);
  const resolved = sum((r) => r.resolved_total);
  const compliance = resolved > 0 ? Math.round((within * 1000) / resolved) / 10 : null;
  const kpi = { isLoading: q.isLoading, isError: q.isError, onRetry: () => q.refetch() };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <FinanceKpiTile
          {...kpi}
          icon={MessageSquareWarning}
          label="Complaints"
          value={n(total)}
          caption="Raised at this property"
        />
        <FinanceKpiTile
          {...kpi}
          icon={ShieldCheck}
          label="Resolved within SLA"
          value={n(within)}
          caption={`${n(resolved)} resolved in all`}
        />
        <FinanceKpiTile
          {...kpi}
          icon={AlertTriangle}
          label="SLA breached"
          value={n(breached)}
          caption="Went past their SLA"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Percent}
          label="Compliance"
          value={compliance === null ? "—" : `${compliance}%`}
          caption="Resolved within SLA, of all resolved"
        />
      </div>

      <ReportCard
        icon={TrendingUp}
        title="SLA compliance by category"
        description="How often complaints are resolved within their SLA"
      >
        <ChartState
          isLoading={q.isLoading}
          isError={q.isError}
          onRetry={() => q.refetch()}
          isEmpty={rows.length === 0}
          emptyText="No complaints yet."
        >
          <SlaComplianceChart data={rows} />
        </ChartState>
      </ReportCard>

      <ReportCard
        icon={ListChecks}
        title="Complaint SLA compliance"
        description="By category and the warden it was assigned to"
        actions={
          showExport ? (
            <ExportButton
              filename="sla-compliance"
              title="Complaint SLA compliance"
              rows={rows}
              columns={slaCsv}
              className="h-10 rounded-xl"
            />
          ) : null
        }
      >
        <ReportTable
          bare
          rows={rows}
          columns={slaCols}
          isLoading={q.isLoading}
          isError={q.isError}
          onRetry={() => q.refetch()}
          rowKey={(r, i) => `${r.category_name}|${r.warden_name}|${i}`}
          empty="No complaints yet."
        />
      </ReportCard>
    </div>
  );
}

/* ----------------------- MONTHLY ATTENDANCE ----------------------- */

interface AttendanceSummaryRow extends Record<string, unknown> {
  student_id: string;
  full_name: string;
  admission_number: string;
  present_days: number;
  absent_days: number;
  late_days: number;
  leave_days: number;
  out_pass_days: number;
  marked_days: number;
  attendance_pct: number | null;
}

/** Attendance % as icon + colour + text (good / watch / low). */
function AttendancePct({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="text-muted-foreground">—</span>;
  const tone =
    pct >= 85
      ? { icon: CircleCheck, className: "bg-success/10 text-success" }
      : pct >= 70
        ? { icon: CircleDashed, className: "bg-info/10 text-info" }
        : pct >= 50
          ? { icon: Clock, className: "bg-warning/10 text-warning" }
          : { icon: AlertTriangle, className: "bg-destructive/10 text-destructive" };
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

const attendanceCols: Column<AttendanceSummaryRow>[] = [
  {
    key: "full_name",
    header: "Student",
    sortable: true,
    render: (r) => {
      const name = r.full_name || "—";
      return (
        <span className="flex items-center gap-2.5">
          <span
            className={cn(
              "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
              avatarTone(r.student_id),
            )}
            aria-hidden="true"
          >
            {name === "—" ? "?" : initials(name)}
          </span>
          <span className="font-medium text-foreground">{name}</span>
        </span>
      );
    },
  },
  { key: "admission_number", header: "Admission #", sortable: true },
  { key: "present_days", header: "Present", align: "right", sortable: true },
  { key: "absent_days", header: "Absent", align: "right", sortable: true },
  { key: "late_days", header: "Late", align: "right", sortable: true },
  { key: "leave_days", header: "Leave", align: "right", sortable: true },
  { key: "out_pass_days", header: "Out-pass", align: "right", sortable: true },
  { key: "marked_days", header: "Marked days", align: "right", sortable: true },
  {
    key: "attendance_pct",
    header: "Attendance %",
    align: "right",
    sortable: true,
    render: (r) => <AttendancePct pct={r.attendance_pct} />,
  },
];

const attendanceCsv: CsvColumn<AttendanceSummaryRow>[] = attendanceCols.map((c) => ({
  key: c.key,
  label: c.header,
}));

function currentMonthValue(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Monthly attendance summary, one row per student. When the parent controls the month (the
 * Attendance page, which has its own month picker), this panel shows no picker of its own.
 * `showKpis={false}` hides the four summary tiles for pages that already show their own KPIs.
 */
export function AttendanceReportPanel({
  propertyId,
  showExport = true,
  showKpis = true,
  totalStudentsTile = false,
  month: controlledMonth,
  onMonthChange,
}: {
  propertyId: string;
  showExport?: boolean;
  /** Show the four summary tiles above the table (off where the page has its own KPI row). */
  showKpis?: boolean;
  /** Swap the first KPI tile from "Students marked" to "Total Students". */
  totalStudentsTile?: boolean;
  /** "YYYY-MM" — when given, the month is controlled by the parent page. */
  month?: string;
  onMonthChange?: (month: string) => void;
}) {
  const [ownMonth, setOwnMonth] = useState(currentMonthValue());
  const monthInput = controlledMonth ?? ownMonth;
  const setMonthInput = (m: string) => {
    if (!m) return;
    if (controlledMonth === undefined) setOwnMonth(m);
    onMonthChange?.(m);
  };
  const month = `${monthInput}-01`;

  const fn = useServerFn(getAttendanceReport);
  const q = useQuery({
    queryKey: ["report-attendance", propertyId, month],
    queryFn: () => fn({ data: { property_id: propertyId, month } }),
  });
  const rows = useMemo(() => (q.data ?? []) as AttendanceSummaryRow[], [q.data]);

  const summary = useMemo(() => {
    const studentsMarked = rows.filter((r) => r.marked_days > 0).length;
    const present = rows.reduce((s, r) => s + r.present_days, 0);
    const absent = rows.reduce((s, r) => s + r.absent_days, 0);
    const withPct = rows.filter((r) => r.attendance_pct !== null);
    const avgPct = withPct.length
      ? Math.round(
          (withPct.reduce((s, r) => s + (r.attendance_pct ?? 0), 0) / withPct.length) * 10,
        ) / 10
      : null;
    return { studentsMarked, totalStudents: rows.length, present, absent, avgPct };
  }, [rows]);
  const kpi = { isLoading: q.isLoading, isError: q.isError, onRetry: () => q.refetch() };

  return (
    <div className="min-w-0 space-y-4">
      {showKpis ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          <FinanceKpiTile
            {...kpi}
            icon={Users}
            label={totalStudentsTile ? "Total students" : "Students marked"}
            value={n(totalStudentsTile ? summary.totalStudents : summary.studentsMarked)}
            caption={totalStudentsTile ? "In this month's report" : "With at least one marked day"}
          />
          <FinanceKpiTile
            {...kpi}
            icon={UserCheck}
            label="Present (days)"
            value={n(summary.present)}
            caption="Across all students"
          />
          <FinanceKpiTile
            {...kpi}
            icon={UserX}
            label="Absent (days)"
            value={n(summary.absent)}
            caption="Across all students"
          />
          <FinanceKpiTile
            {...kpi}
            icon={TrendingUp}
            label="Average attendance"
            value={summary.avgPct === null ? "—" : `${summary.avgPct}%`}
            caption="Of students with marked days"
          />
        </div>
      ) : null}

      <ReportCard
        icon={CalendarCheck}
        title="Attendance summary"
        description="Days present, absent, late, on leave and out per student"
        actions={
          <>
            {controlledMonth === undefined ? (
              <MonthPicker
                value={monthInput}
                maxMonth={currentMonthValue()}
                onChange={setMonthInput}
              />
            ) : null}
            {showExport ? (
              <ExportButton
                filename={`attendance-report-${month}`}
                title={`Attendance summary — ${month}`}
                rows={rows}
                columns={attendanceCsv}
                className="h-10 rounded-xl"
              />
            ) : null}
          </>
        }
      >
        <ReportTable
          bare
          rows={rows}
          columns={attendanceCols}
          isLoading={q.isLoading}
          isError={q.isError}
          onRetry={() => q.refetch()}
          rowKey={(r) => r.student_id}
          empty="No attendance marked for this month yet."
        />
      </ReportCard>
    </div>
  );
}
