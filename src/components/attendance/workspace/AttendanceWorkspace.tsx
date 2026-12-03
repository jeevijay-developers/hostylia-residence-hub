import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  CircleCheck,
  CircleX,
  Minus,
  Users,
} from "lucide-react";

import { LeaveReviewPanel } from "@/components/attendance/LeaveReviewPanel";
import { OverdueOutPassAlerts } from "@/components/attendance/OverdueOutPassAlerts";
import { ALL_ROOMS } from "@/components/attendance/RoomSelector";
import { lazyChart } from "@/components/charts/lazy-chart";
import { AttendanceDaySummaryBar } from "@/components/attendance/workspace/AttendanceDaySummaryBar";
import { AttendancePageHeader } from "@/components/attendance/workspace/AttendancePageHeader";
import {
  ALL,
  AttendanceRosterCard,
  SEARCH_MAX,
  type RosterFilterState,
} from "@/components/attendance/workspace/AttendanceRosterCard";
import { MarkAttendanceDialog } from "@/components/attendance/workspace/MarkAttendanceDialog";
import { KpiTile } from "@/components/hostel/overview/KpiTile";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import {
  DAY_STATUS_LABEL,
  DAY_STATUS_ORDER,
  formatMonth,
  trendPeriod,
  useAttendanceAverage,
  useAttendanceDayRosterFetcher,
  useAttendanceDaySummary,
  useAttendanceScope,
  useAttendanceWindow,
  type AttendanceDayFilters,
  type AttendanceDayRow,
  type TrendWindow,
} from "@/lib/attendance-day";
import { downloadCsv } from "@/lib/csv-export";
import { localDateInTimezone, useAttendanceRoomCounts, usePropertyTimezone } from "@/lib/ops";
import { formatClock, formatDay, shareOf } from "@/lib/property-attendance";
import { usePropertyRoomsStructure } from "@/lib/rooms-beds";
import type { AttendanceArea, AttendancePermissions } from "@/lib/attendance-access";
import type { TodayStatus } from "@/lib/property-attendance";
import { cn, getErrorMessage } from "@/lib/utils";

// The monthly report sits at the bottom of the page: it loads after the page, like the charts.
const AttendanceReportPanel = lazyChart(
  () => import("@/components/reports/panels").then((m) => m.AttendanceReportPanel),
  420,
);
// Charts load after the page renders (see lazyChart): the chart library stays out of this page's bundle.
const AttendanceTrendWindowCard = lazyChart(
  () =>
    import("@/components/attendance/workspace/AttendanceDayCharts").then(
      (m) => m.AttendanceTrendWindowCard,
    ),
  340,
);
const TodayAttendanceDonutCard = lazyChart(
  () =>
    import("@/components/attendance/workspace/AttendanceDayCharts").then(
      (m) => m.TodayAttendanceDonutCard,
    ),
  340,
);

function SharePill({
  value,
  total,
  tone,
}: {
  value: number;
  total: number;
  tone: "success" | "destructive";
}) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        tone === "success" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
      )}
      title="Share of all students"
    >
      {shareOf(value, total)}
    </span>
  );
}

function DeltaPill({
  deltaPp,
  previousPct,
}: {
  deltaPp: number | null;
  previousPct: number | null;
}) {
  if (deltaPp == null) return null;
  const Icon = deltaPp > 0 ? ArrowUp : deltaPp < 0 ? ArrowDown : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        deltaPp > 0
          ? "bg-success/10 text-success"
          : deltaPp < 0
            ? "bg-destructive/10 text-destructive"
            : "bg-muted text-muted-foreground",
      )}
      title={`Previous 30 days: ${previousPct ?? "—"}%`}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {deltaPp > 0 ? "+" : ""}
      {deltaPp} pp
    </span>
  );
}

/**
 * The Attendance page body, shared by /admin/attendance and /warden/attendance
 * (mirrors the Students workspace pattern): one property, its KPIs, trend and
 * today's split, the day roster with mark / clear actions, leave review,
 * overdue out-pass alerts and the monthly summary.
 *
 * Everything is read with the caller's own RLS client. A block-scoped Warden
 * only gets the students, counts and blocks their attendance scope covers
 * (getAttendanceScope / the roster server fns), and every row carries whether
 * its block allows marking / clearing. `permissions` hides what the caller's
 * role can't do at all; the database re-checks every write.
 */
export function AttendanceWorkspace({
  area,
  propertyId,
  permissions,
  initialStatus,
  headerExtra,
  mobileFirst = false,
}: {
  area: AttendanceArea;
  propertyId: string;
  permissions: AttendancePermissions;
  /** Preselected status filter (e.g. /warden/attendance?status=ABSENT from the daily brief). */
  initialStatus?: TodayStatus;
  /** Optional extra content shown with the header actions. */
  headerExtra?: ReactNode;
  /**
   * Phone-first layout (Warden and Accountant staff screens): below lg a day
   * summary card (counts that double as status filters; it scrolls with the
   * page, not sticky) sits above the roster, and the roster, leave review and
   * alerts come before the trend chart; the KPI tiles and today's donut (both
   * repeat the summary card) are lg+ only, and the header / roster filters use
   * compact phone rows. From lg the page is exactly the default layout. Admin
   * leaves this off.
   */
  mobileFirst?: boolean;
}) {
  // "Today" is the property's local date, not UTC (UTC is still yesterday
  // between 00:00 and 05:30 IST). Starts on the IST date (the DB default zone)
  // and moves to the property's own zone once it loads, unless already changed.
  const timezoneQ = usePropertyTimezone(propertyId);
  const today = localDateInTimezone(timezoneQ.data);
  const [date, setDate] = useState(() => localDateInTimezone(null));
  const [month, setMonth] = useState(() => localDateInTimezone(null).slice(0, 7));
  useEffect(() => {
    if (!timezoneQ.data) return;
    const istToday = localDateInTimezone(null);
    const local = localDateInTimezone(timezoneQ.data);
    setDate((d) => (d === istToday ? local : d));
    setMonth((m) => (m === istToday.slice(0, 7) ? local.slice(0, 7) : m));
  }, [timezoneQ.data]);
  const [trendRange, setTrendRange] = useState<TrendWindow>("7");
  const [isMarkOpen, setIsMarkOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  /* ---------------------------------------------------------- filters */
  // The caller remounts the workspace per property (key), so filters never leak across.
  const [filters, setFilters] = useState<RosterFilterState>(() => ({
    search: "",
    blockId: ALL,
    floorId: ALL,
    roomNumber: ALL_ROOMS,
    status: initialStatus ?? ALL,
  }));
  const q = useDebouncedValue(filters.search.trim().slice(0, SEARCH_MAX), 300);

  const structureQ = usePropertyRoomsStructure(propertyId);
  const roomsQ = useAttendanceRoomCounts(propertyId);
  const scopeQ = useAttendanceScope(propertyId);
  const structure = structureQ.data;
  const scope = scopeQ.data;
  /**
   * Whether the caller may see attendance for a block (null = rooms without a
   * block). An Admin sees all; a Warden only the blocks can_view_attendance
   * allows — nothing until their scope has loaded.
   */
  const canSeeBlock = useMemo(() => {
    if (area === "admin") return () => true;
    if (!scope) return () => false;
    if (scope.isAdmin) return () => true;
    const byBlock = new Map(scope.blocks.map((b) => [b.id, b.rights.view]));
    return (blockId: string | null) =>
      blockId ? (byBlock.get(blockId) ?? scope.unassigned.view) : scope.unassigned.view;
  }, [area, scope]);
  const blocks = useMemo(
    () =>
      (structure?.blocks ?? [])
        .filter((b) => canSeeBlock(b.id))
        .map((b) => ({ id: b.id, label: b.name })),
    [structure, canSeeBlock],
  );
  const floors = useMemo(() => {
    const names = new Map((structure?.blocks ?? []).map((b) => [b.id, b.name]));
    return (structure?.floors ?? [])
      .filter((f) => canSeeBlock(f.block_id))
      .filter((f) => filters.blockId === ALL || f.block_id === filters.blockId)
      .map((f) => ({
        id: f.id,
        label:
          filters.blockId === ALL && names.size > 1 && f.block_id && names.has(f.block_id)
            ? `${names.get(f.block_id)} · ${f.name}`
            : f.name,
      }));
  }, [structure, filters.blockId, canSeeBlock]);
  // Occupied rooms the caller can see (the marking dialog's room picker).
  const scopedRooms = useMemo(() => {
    const list = roomsQ.data;
    if (!list || area === "admin" || scope?.isAdmin) return list;
    if (!structure) return undefined;
    const blockOf = new Map(structure.rooms.map((r) => [r.id, r.block_id]));
    return list.filter(
      (r) => blockOf.has(r.room_id) && canSeeBlock(blockOf.get(r.room_id) ?? null),
    );
  }, [roomsQ.data, area, scope, structure, canSeeBlock]);
  // Occupied rooms with their student counts, narrowed to the chosen block / floor
  // (and, for a Warden, to the blocks they can see).
  const roomOptions = useMemo(() => {
    const list = roomsQ.data;
    const isScoped = area !== "admin" && !scope?.isAdmin;
    if (!list) return list;
    if (!structure) return isScoped ? undefined : list;
    if (!isScoped && filters.blockId === ALL && filters.floorId === ALL) return list;
    const where = new Map(structure.rooms.map((r) => [r.id, r]));
    return list.filter((r) => {
      const room = where.get(r.room_id);
      return (
        !!room &&
        canSeeBlock(room.block_id) &&
        (filters.blockId === ALL || room.block_id === filters.blockId) &&
        (filters.floorId === ALL || room.floor_id === filters.floorId)
      );
    });
  }, [roomsQ.data, structure, filters.blockId, filters.floorId, area, scope, canSeeBlock]);

  const serverFilters: AttendanceDayFilters = {
    blockId: filters.blockId === ALL ? null : filters.blockId,
    floorId: filters.floorId === ALL ? null : filters.floorId,
    roomId:
      filters.roomNumber === ALL_ROOMS
        ? null
        : (roomOptions?.find((r) => r.room_number === filters.roomNumber)?.room_id ?? null),
    status: DAY_STATUS_ORDER.find((s) => s === filters.status) ?? null,
    q,
  };

  /* ------------------------------------------------------------- data */
  const todayQ = useAttendanceDaySummary(propertyId, today);
  const daySummaryQ = useAttendanceDaySummary(propertyId, date);
  const averageQ = useAttendanceAverage(propertyId);
  const period = trendPeriod(month, today, trendRange);
  const windowQ = useAttendanceWindow(propertyId, period.from, period.to);
  const fetchRoster = useAttendanceDayRosterFetcher();

  const counts = todayQ.data?.counts;
  const students = todayQ.data?.students ?? 0;
  const dayLabel = formatDay(date);
  const periodLabel =
    period.from > period.to
      ? formatMonth(month)
      : `${formatDay(period.from)} – ${formatDay(period.to)}`;

  const exportCsv = async () => {
    setIsExporting(true);
    try {
      const rows: AttendanceDayRow[] = [];
      let tz = "Asia/Kolkata";
      for (let page = 0; page < 100; page += 1) {
        const res = await fetchRoster({
          data: {
            property_id: propertyId,
            date,
            block_id: serverFilters.blockId,
            floor_id: serverFilters.floorId,
            room_id: serverFilters.roomId,
            status: serverFilters.status,
            q: serverFilters.q,
            page,
            page_size: 1000,
          },
        });
        tz = res.timeZone;
        rows.push(...res.rows);
        if (rows.length >= res.total || res.rows.length === 0) break;
      }
      if (rows.length === 0) {
        toast.info("No students to export for these filters.");
        return;
      }
      downloadCsv(
        `attendance-${date}.csv`,
        [
          "#",
          "Student",
          "Admission ID",
          "Room",
          "Bed",
          "Block",
          "Floor",
          "Status",
          "Marked at",
          "Remark",
        ],
        rows.map((r, i) => [
          i + 1,
          r.full_name,
          r.admission_number,
          r.room ?? "",
          r.bed ?? "",
          r.block ?? "",
          r.floor ?? "",
          DAY_STATUS_LABEL[r.status],
          r.mark && r.mark.status === r.status ? formatClock(r.mark.marked_at, tz) : "",
          r.mark?.notes ?? "",
        ]),
      );
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn’t export the attendance roster"));
    } finally {
      setIsExporting(false);
    }
  };

  // Below lg, `mobileFirst` reorders sections with flex `order`; from lg every
  // order resets to 0, i.e. DOM order — the same page as the default layout.
  const order = (n: string) => (mobileFirst ? n : undefined);
  const donutCard = (
    <TodayAttendanceDonutCard
      summary={todayQ.data}
      isLoading={todayQ.isLoading}
      isError={todayQ.isError}
      onRetry={() => void todayQ.refetch()}
    />
  );

  return (
    <div
      className={cn(
        "w-full pb-10",
        mobileFirst ? "flex flex-col gap-4 sm:gap-5" : "space-y-4 sm:space-y-5",
      )}
    >
      <AttendancePageHeader
        month={month}
        maxMonth={today.slice(0, 7)}
        onMonthChange={setMonth}
        onExport={permissions.canExport ? () => void exportCsv() : undefined}
        isExporting={isExporting}
        onMarkAttendance={permissions.canMark ? () => setIsMarkOpen(true) : undefined}
        extra={headerExtra}
      />

      {mobileFirst ? (
        <AttendanceDaySummaryBar
          className="lg:hidden"
          dayLabel={dayLabel}
          isToday={date === today}
          students={daySummaryQ.data?.students ?? 0}
          counts={daySummaryQ.data?.counts}
          isLoading={daySummaryQ.isLoading}
          isError={daySummaryQ.isError}
          onRetry={() => void daySummaryQ.refetch()}
          activeStatus={filters.status}
          onStatusChange={(status) => setFilters((f) => ({ ...f, status }))}
        />
      ) : null}

      {/* KPIs — today (property-local) and the last 30 days. Under `mobileFirst`
          they are lg+ only: below lg the day summary card above already shows the
          day's students and status counts, and the trend chart the recent rate. */}
      <div
        className={cn(
          "grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4",
          mobileFirst && "max-lg:hidden",
        )}
      >
        <KpiTile
          icon={Users}
          label="Total Students"
          value={todayQ.isError ? null : students}
          isLoading={todayQ.isLoading}
          caption={
            todayQ.isError ? "Couldn’t load today’s attendance" : "Active, counted for attendance"
          }
        />
        <KpiTile
          icon={CircleCheck}
          tone="success"
          label="Present Today"
          value={todayQ.isError ? null : (counts?.PRESENT ?? 0)}
          isLoading={todayQ.isLoading}
          badge={
            counts ? <SharePill value={counts.PRESENT} total={students} tone="success" /> : null
          }
          caption={
            counts?.LATE ? `+ ${counts.LATE.toLocaleString("en-IN")} late` : "Marked present today"
          }
        />
        <KpiTile
          icon={CircleX}
          tone="destructive"
          label="Absent Today"
          value={todayQ.isError ? null : (counts?.ABSENT ?? 0)}
          isLoading={todayQ.isLoading}
          badge={
            counts ? <SharePill value={counts.ABSENT} total={students} tone="destructive" /> : null
          }
          caption={
            counts?.NOT_MARKED
              ? `${counts.NOT_MARKED.toLocaleString("en-IN")} not marked yet`
              : "Marked absent today"
          }
        />
        <KpiTile
          icon={CalendarCheck}
          label="Avg. Attendance"
          value={averageQ.isError ? null : (averageQ.data?.pct ?? null)}
          suffix="%"
          isLoading={averageQ.isLoading}
          badge={
            averageQ.data ? (
              <DeltaPill deltaPp={averageQ.data.deltaPp} previousPct={averageQ.data.previousPct} />
            ) : null
          }
          caption={
            averageQ.isError
              ? "Couldn’t load the 30-day average"
              : averageQ.data && averageQ.data.pct == null
                ? "Nothing marked in the last 30 days"
                : "Last 30 days (vs. previous 30 days)"
          }
        />
      </div>

      <div
        className={cn(
          "grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]",
          order("max-lg:order-6"),
        )}
      >
        <AttendanceTrendWindowCard
          range={trendRange}
          onRangeChange={setTrendRange}
          periodLabel={periodLabel}
          points={windowQ.data?.points}
          isLoading={windowQ.isLoading}
          isRefreshing={windowQ.isPlaceholderData}
          isError={windowQ.isError}
          onRetry={() => void windowQ.refetch()}
        />
        {mobileFirst ? (
          // Below lg the day summary card shows the same status split: lg+ only.
          <div className="max-lg:hidden lg:contents">{donutCard}</div>
        ) : (
          donutCard
        )}
      </div>

      {/* Both render nothing when there is nothing to act on. */}
      <OverdueOutPassAlerts propertyId={propertyId} />
      {permissions.canReviewLeave ? <LeaveReviewPanel propertyId={propertyId} /> : null}

      <AttendanceRosterCard
        area={area}
        permissions={permissions}
        propertyId={propertyId}
        date={date}
        today={today}
        onDateChange={setDate}
        filterState={filters}
        onFilterChange={(patch) => setFilters((f) => ({ ...f, ...patch }))}
        serverFilters={serverFilters}
        blocks={blocks}
        floors={floors}
        rooms={roomOptions}
        isRoomsLoading={roomsQ.isLoading}
        isRoomsError={roomsQ.isError}
        onRoomsOpen={() => void roomsQ.refetch()}
        isStructureError={structureQ.isError}
        onStructureRetry={() => void structureQ.refetch()}
        studentTotal={daySummaryQ.data?.students ?? students}
        mobileFirst={mobileFirst}
      />

      {/* Monthly summary — follows the month picker in the header. */}
      {permissions.canViewReports ? (
        <section className={cn("border-t border-border/60 pt-6", order("max-lg:order-7"))}>
          <AttendanceReportPanel
            propertyId={propertyId}
            totalStudentsTile
            month={month}
            onMonthChange={setMonth}
          />
        </section>
      ) : null}

      <MarkAttendanceDialog
        propertyId={propertyId}
        rooms={{
          list: scopedRooms,
          isLoading: roomsQ.isLoading,
          isError: roomsQ.isError,
          onOpen: () => void roomsQ.refetch(),
        }}
        open={isMarkOpen}
        onOpenChange={setIsMarkOpen}
        date={date}
        today={today}
        dayLabel={dayLabel}
        todayLabel={formatDay(today)}
        studentTotal={daySummaryQ.data?.students ?? students}
        unmarkedCount={daySummaryQ.data?.counts.NOT_MARKED ?? null}
        onGoToToday={() => setDate(today)}
      />
    </div>
  );
}
