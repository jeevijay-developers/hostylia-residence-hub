import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Building2,
  CalendarCheck,
  CalendarClock,
  UserCog,
  UserRoundCheck,
  Users,
} from "lucide-react";

import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { StaffAttendanceRegister } from "@/components/hostel/staff/StaffAttendanceRegister";
import { StaffDetailsSheet } from "@/components/hostel/staff/StaffDetailsSheet";
import { StaffDirectoryCard } from "@/components/hostel/staff/StaffDirectoryCard";
import { StaffByRoleCard } from "@/components/hostel/staff/StaffSideCards";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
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

  const propertyRowQ = useQuery({
    queryKey: ["warden-own-property-row", propertyId, "name"],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name")
        .eq("id", propertyId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your property. Please try again.");
      return data;
    },
  });

  const header = (
    <ModulePageHeader
      icon={UserCog}
      title="Staff"
      description="Who works at your property — view only. Your Hostel Admin manages the roster."
      actions={
        propertyRowQ.data ? (
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
            <Building2 className="h-4 w-4" aria-hidden="true" />
            {propertyRowQ.data.name}
          </span>
        ) : null
      }
    />
  );

  const isLoading =
    roleQ.isLoading || (!!userId && propQ.isLoading) || (!!propertyId && propertyRowQ.isLoading);
  if (isLoading) {
    return (
      <div className="w-full space-y-4 sm:space-y-5" aria-busy="true" aria-label="Loading staff">
        {header}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  if (roleQ.isError || propQ.isError || propertyRowQ.isError) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        {header}
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <p className="text-sm text-foreground">
            We couldn't load your property. Please try again.
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              if (roleQ.isError) void roleQ.refetch();
              if (propQ.isError) void propQ.refetch();
              if (propertyRowQ.isError) void propertyRowQ.refetch();
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (!tenantId || !propertyRowQ.data) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        {header}
        <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
          <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            No property is assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {header}
      {/* Remount per property so filters, pages and the open panel never leak across. */}
      <WardenStaffRoster key={propertyRowQ.data.id} propertyId={propertyRowQ.data.id} />
    </div>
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
    onRetry: () => summaryQ.refetch(),
  };
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        <FinanceKpiTile
          {...kpi}
          icon={Users}
          label="Total staff"
          value={n(kpis.total)}
          caption="On your property's roster"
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

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_380px]">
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
