import { useMemo, useState } from "react";
import {
  Building2,
  CalendarCheck,
  CalendarClock,
  CircleCheck,
  Eye,
  UserCog,
  UserRoundCheck,
  Users,
} from "lucide-react";

import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { StaffAttendanceRegister } from "@/components/hostel/staff/StaffAttendanceRegister";
import { StaffDetailsSheet } from "@/components/hostel/staff/StaffDetailsSheet";
import { StaffDirectoryCard } from "@/components/hostel/staff/StaffDirectoryCard";
import { StaffByRoleCard } from "@/components/hostel/staff/StaffSideCards";
import { IconTile, StatTile, TonePill, softCardClasses } from "@/components/student/ui";
import { useWardenPropertyRow } from "@/components/warden/brief/useWardenPropertyRow";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { localDateInTimezone, usePropertyTimezone } from "@/lib/ops";
import {
  staffKpis,
  staffOnLeaveToday,
  useStaffBlocks,
  useStaffSummary,
  type StaffDesignation,
} from "@/lib/property-staff";
import { useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";

/**
 * /warden/staff — a read-only view of the Warden's own property staff roster: who works there,
 * their role, shift and contact details, today's attendance, and each person's month calendar.
 * Adding, editing, attendance marking and leave stay with the Hostel Admin (the property's Staff
 * tab). The database lets a Warden read this roster (warden_can_read_property) and nothing more.
 */
export function WardenStaffPage() {
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const userId = roleQ.data?.userId ?? null;
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  const propertyRowQ = useWardenPropertyRow(propertyId);

  const isLoading =
    roleQ.isLoading || (!!userId && propQ.isLoading) || (!!propertyId && propertyRowQ.isLoading);
  if (isLoading) {
    return (
      <WardenScreen title="Staff" width="wide">
        <div aria-busy="true" className="space-y-5">
          <span className="sr-only">Loading staff</span>
          <Skeleton className="h-8 w-56 rounded-full lg:ml-auto" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-2 lg:gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-32 rounded-2xl lg:h-28" />
            ))}
          </div>
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }

  if (roleQ.isError || propQ.isError || propertyRowQ.isError) {
    return (
      <WardenScreen title="Staff" width="wide">
        <WardenErrorState
          title="We couldn't load your property"
          onRetry={() => {
            if (roleQ.isError) void roleQ.refetch();
            if (propQ.isError) void propQ.refetch();
            if (propertyRowQ.isError) void propertyRowQ.refetch();
          }}
          isRetrying={roleQ.isFetching || propQ.isFetching || propertyRowQ.isFetching}
        />
      </WardenScreen>
    );
  }

  if (!tenantId || !propertyRowQ.data) {
    return (
      <WardenScreen title="Staff" width="wide">
        <div
          className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}
        >
          <IconTile icon={Building2} tone="muted" size="lg" shape="circle" />
          <p className="max-w-sm text-sm text-muted-foreground">
            No property is assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      </WardenScreen>
    );
  }

  return (
    <WardenScreen title="Staff" width="wide">
      {/* Context instead of a page subtitle: the roster is read-only. (No property chip: a
          Warden works in one property, so its name would only repeat on every screen.)
          Desktop: a right-aligned info row, like the module pages' actions row. */}
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        <TonePill tone="info" icon={Eye} size="md">
          View only
          <span className="sr-only sm:not-sr-only"> · managed by your Hostel Admin</span>
        </TonePill>
      </div>
      {/* Remount per property so filters, pages and the open panel never leak across. */}
      <WardenStaffRoster key={propertyRowQ.data.id} propertyId={propertyRowQ.data.id} />
    </WardenScreen>
  );
}

function WardenStaffRoster({ propertyId }: { propertyId: string }) {
  const tzQ = usePropertyTimezone(propertyId);
  const today = localDateInTimezone(tzQ.data);
  const summaryQ = useStaffSummary(propertyId, today);
  const blocksQ = useStaffBlocks(propertyId);

  const summary = summaryQ.data ?? null;
  const summaryFailed = summaryQ.isError;
  const staff = useMemo(() => summary?.staff ?? [], [summary]);
  const blockNames = useMemo(
    () => new Map((blocksQ.data ?? []).map((b) => [b.id, b.name])),
    [blocksQ.data],
  );
  const leaveToday = useMemo(
    () => (summary ? staffOnLeaveToday(summary) : summaryFailed ? [] : null),
    [summary, summaryFailed],
  );
  const kpis = useMemo(
    () => (summary ? staffKpis(summary) : { total: 0, active: 0, onDutyToday: 0, onLeave: 0 }),
    [summary],
  );
  const roleCounts = useMemo(() => {
    const out: Partial<Record<StaffDesignation, number>> = {};
    for (const s of staff) out[s.designation] = (out[s.designation] ?? 0) + 1;
    return out;
  }, [staff]);

  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewing = viewingId ? (staff.find((s) => s.id === viewingId) ?? null) : null;

  const kpi = {
    isLoading: summaryQ.isLoading,
    isError: summaryFailed,
    onRetry: () => void summaryQ.refetch(),
  };
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <>
      <section aria-label="Staff at a glance">
        {/* Phones / tablets (below lg): the student-kit tiles, unchanged. */}
        <div className="grid grid-cols-2 gap-3 lg:hidden lg:grid-cols-4 lg:gap-4">
          <StatTile
            {...kpi}
            icon={Users}
            tone="primary"
            label="Total staff"
            value={n(kpis.total)}
            caption="On the roster"
            captionIcon={UserCog}
          />
          <StatTile
            {...kpi}
            icon={UserRoundCheck}
            tone="success"
            label="Active"
            value={n(kpis.active)}
            caption="Not on leave"
            captionIcon={CircleCheck}
          />
          <StatTile
            {...kpi}
            icon={CalendarCheck}
            tone="info"
            label="On duty today"
            value={n(kpis.onDutyToday)}
            caption="Marked present"
            captionIcon={CircleCheck}
          />
          <StatTile
            {...kpi}
            icon={CalendarClock}
            tone="warning"
            label="On leave"
            value={n(kpis.onLeave)}
            caption="Today"
            captionIcon={CalendarClock}
          />
        </div>
        {/* Desktop (lg+): the reference KPI row, as on the Admin property Staff tab. Same data. */}
        <div className="hidden grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid xl:grid-cols-4">
          <FinanceKpiTile
            {...kpi}
            icon={Users}
            label="Total staff"
            value={n(kpis.total)}
            caption="On this property's roster"
          />
          <FinanceKpiTile
            {...kpi}
            icon={UserRoundCheck}
            label="Active"
            value={n(kpis.active)}
            caption="Working, not on leave"
          />
          <FinanceKpiTile
            {...kpi}
            icon={CalendarCheck}
            label="On duty today"
            value={n(kpis.onDutyToday)}
            caption="Marked present today"
          />
          <FinanceKpiTile
            {...kpi}
            icon={CalendarClock}
            label="On leave"
            value={n(kpis.onLeave)}
            caption="On leave today"
          />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <StaffDirectoryCard
          propertyId={propertyId}
          leaveToday={leaveToday}
          // App logins are Admin business (Staff & permissions); a Warden only sees the roster.
          logins={[]}
          blockNames={blockNames}
          actions={{ onView: (s) => setViewingId(s.id) }}
        />
        <div className="2xl:self-start">
          <StaffByRoleCard
            counts={roleCounts}
            isLoading={summaryQ.isLoading}
            isError={summaryFailed}
          />
        </div>
      </div>

      <StaffAttendanceRegister
        propertyId={propertyId}
        staff={staff}
        today={today}
        isRosterLoading={summaryQ.isLoading}
      />

      {viewing ? (
        <StaffDetailsSheet
          key={viewing.id}
          staff={viewing}
          propertyId={propertyId}
          today={today}
          todayMark={summary?.today.get(viewing.id)}
          blockName={viewing.block_id ? (blockNames.get(viewing.block_id) ?? null) : null}
          onClose={() => setViewingId(null)}
        />
      ) : null}
    </>
  );
}
