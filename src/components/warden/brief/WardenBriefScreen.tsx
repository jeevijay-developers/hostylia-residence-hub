import { useId, useMemo } from "react";
import {
  Building2,
  CalendarClock,
  CircleCheck,
  CircleX,
  Clock,
  DoorOpen,
  Hourglass,
  MessageSquareWarning,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from "lucide-react";

import { RefundApprovalList } from "@/components/finance/RefundApprovalList";
import { KycApprovalsCard } from "@/components/hostel/students/KycApprovalsCard";
import { KycApprovalQueueCard } from "@/components/students/KycApprovalQueue";
import { IconTile, SectionTitle, softCardClasses } from "@/components/student/ui";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { usePendingComplaints } from "@/lib/complaint";
import { useAttendance, useGatePasses, useStudentsInProperty, useVisitors } from "@/lib/ops";
import { useMyStaffProperty, useWardenPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { useRecentActivity } from "@/lib/warden-activity";
import { cn } from "@/lib/utils";
import { BriefGreeting } from "./BriefGreeting";
import { BriefKpiTile } from "./BriefKpiTile";
import type { BriefPanelVariant } from "./BriefPanel";
import { BriefQuickAccess } from "./BriefQuickAccess";
import { BriefRecentActivity } from "./BriefRecentActivity";
import { BriefStatTile, type BriefStatTileProps } from "./BriefStatTile";
import { MessMenuLinkCard } from "./MessMenuLinkCard";
import { PendingComplaintsPanel } from "./PendingComplaintsPanel";
import { PendingGatePassesPanel } from "./PendingGatePassesPanel";
import { useIsDesktopBrief } from "./useIsDesktopBrief";

// Matches warden.gate's own "pending" definition (APPROVAL_FILTER_STATUSES.PENDING):
// a request awaiting parent sign-off is still a pending gate pass a warden can act on.
const PENDING_GATE_PASS_STATUSES = ["PENDING_WARDEN", "PENDING_PARENT"];

/**
 * /warden/daily-brief — the warden's home, modelled on the student Home:
 * greeting, today's KPI tiles (same queries, counts and deep links as before),
 * Quick access to the secondary modules (replaces the mobile hamburger sheet),
 * today's priorities (pending gate passes, pending complaints, mess menu, KYC
 * approvals) and the recent-activity timeline. No visible page title — the
 * top bar shows the brand on this screen; WardenScreen renders the sr-only h1.
 *
 * Desktop (lg+) renders the reference module-page anatomy instead (shadcn
 * Cards, KPI tiles, main + side columns); phones/tablets keep the student-kit
 * layout. Both trees read the same query results computed here.
 */
export function WardenBriefScreen() {
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const tenantId = role.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  const { can } = useWardenPermissions();
  const today = new Date().toISOString().slice(0, 10);
  const prioritiesId = useId();
  const isDesktop = useIsDesktopBrief();

  const studentsQ = useStudentsInProperty(propertyId, { page: 0, pageSize: 1 });
  const studentTotal = studentsQ.data?.total ?? 0;
  const attendanceQ = useAttendance(propertyId, today);
  // Pending (OPEN_COMPLAINT_STATUSES) only, filtered, SLA-sorted and counted in the database.
  const complaintsQ = usePendingComplaints(propertyId);
  const gatePassesQ = useGatePasses(propertyId, PENDING_GATE_PASS_STATUSES);
  const visitorsQ = useVisitors(propertyId);
  const activity = useRecentActivity(propertyId);

  const attendanceCounts = useMemo(() => {
    const counts = { PRESENT: 0, ABSENT: 0, LATE: 0, ON_LEAVE: 0 };
    const seen = new Set<string>();
    for (const a of attendanceQ.data ?? []) {
      const status = a.status;
      if (
        status === "PRESENT" ||
        status === "ABSENT" ||
        status === "LATE" ||
        status === "ON_LEAVE"
      ) {
        counts[status] += 1;
      }
      seen.add(a.student_id);
    }
    // Unmarked active students count as present (unchanged from the previous brief).
    counts.PRESENT += Math.max(0, studentTotal - seen.size);
    return counts;
  }, [attendanceQ.data, studentTotal]);

  const pendingComplaints = useMemo(() => complaintsQ.data?.rows ?? [], [complaintsQ.data]);
  const pendingComplaintTotal = complaintsQ.data?.total ?? 0;

  const visitorsToday = useMemo(
    () =>
      (visitorsQ.data ?? []).filter((v) => {
        const expected = v.expected_at?.slice(0, 10);
        const checkedIn = v.checked_in_at?.slice(0, 10);
        return expected === today || checkedIn === today;
      }),
    [visitorsQ.data, today],
  );

  const scopeLoading = role.isLoading || (!!userId && propQ.isLoading);
  const scopeError = role.isError || propQ.isError;
  const hasNoProperty = !scopeLoading && !scopeError && !propertyId;

  // The six KPIs (same queries, counts, deep links and loading/error rules on
  // every layout): phones render BriefStatTile, desktop renders BriefKpiTile.
  const kpis: BriefStatTileProps[] = [
    {
      icon: Users,
      tone: "info",
      label: "Active Students",
      value: studentTotal,
      caption: "Registered",
      captionIcon: UserCheck,
      link: { to: "/warden/students", search: { status: "ACTIVE" } },
      isLoading: scopeLoading || studentsQ.isLoading,
      isError: studentsQ.isError,
      onRetry: () => void studentsQ.refetch(),
    },
    {
      icon: UserCheck,
      tone: "success",
      label: "Present",
      value: attendanceCounts.PRESENT,
      caption: "Today",
      captionIcon: CircleCheck,
      link: { to: "/warden/attendance", search: { status: "PRESENT" } },
      isLoading: scopeLoading || studentsQ.isLoading || attendanceQ.isLoading,
      isError: studentsQ.isError || attendanceQ.isError,
      onRetry: () => {
        if (studentsQ.isError) void studentsQ.refetch();
        if (attendanceQ.isError) void attendanceQ.refetch();
      },
    },
    {
      icon: UserX,
      tone: "danger",
      label: "Absent",
      value: attendanceCounts.ABSENT,
      caption: "Today",
      captionIcon: CircleX,
      link: { to: "/warden/attendance", search: { status: "ABSENT" } },
      isLoading: scopeLoading || attendanceQ.isLoading,
      isError: attendanceQ.isError,
      onRetry: () => void attendanceQ.refetch(),
    },
    {
      icon: MessageSquareWarning,
      tone: "warning",
      label: "Pending Complaints",
      value: pendingComplaintTotal,
      caption: "To resolve",
      captionIcon: Clock,
      link: { to: "/warden/complaints", search: { status: "PENDING" } },
      isLoading: scopeLoading || complaintsQ.isLoading,
      isError: complaintsQ.isError,
      onRetry: () => void complaintsQ.refetch(),
    },
    {
      icon: DoorOpen,
      tone: "primary",
      label: "Pending Gate Pass",
      value: gatePassesQ.data?.length ?? 0,
      caption: "Awaiting approval",
      captionIcon: Hourglass,
      link: { to: "/warden/gate" },
      isLoading: scopeLoading || gatePassesQ.isLoading,
      isError: gatePassesQ.isError,
      onRetry: () => void gatePassesQ.refetch(),
    },
    {
      icon: UserPlus,
      tone: "violet",
      label: "Visitors Today",
      value: visitorsToday.length,
      caption: "Expected or in",
      captionIcon: CalendarClock,
      link: { to: "/warden/gate", search: { view: "visitors-today" } },
      isLoading: scopeLoading || visitorsQ.isLoading,
      isError: visitorsQ.isError,
      onRetry: () => void visitorsQ.refetch(),
    },
  ];

  const scopeErrorState = (
    <WardenErrorState
      title="Couldn't load your property"
      onRetry={() => {
        if (role.isError) void role.refetch();
        if (propQ.isError) void propQ.refetch();
      }}
      isRetrying={role.isFetching || propQ.isFetching}
    />
  );

  const gatePassesPanel = (variant: BriefPanelVariant) => (
    <PendingGatePassesPanel
      variant={variant}
      passes={gatePassesQ.data ?? []}
      isLoading={scopeLoading || gatePassesQ.isLoading}
      isError={gatePassesQ.isError}
      isRetrying={gatePassesQ.isFetching}
      onRetry={() => void gatePassesQ.refetch()}
    />
  );
  const complaintsPanel = (variant: BriefPanelVariant) => (
    <PendingComplaintsPanel
      variant={variant}
      complaints={pendingComplaints}
      total={pendingComplaintTotal}
      isLoading={scopeLoading || complaintsQ.isLoading}
      isError={complaintsQ.isError}
      isRetrying={complaintsQ.isFetching}
      onRetry={() => void complaintsQ.refetch()}
    />
  );
  const activityPanel = (variant: BriefPanelVariant) => (
    <BriefRecentActivity
      variant={variant}
      items={activity.items}
      isLoading={scopeLoading || activity.isLoading}
      isError={activity.isError}
      isRetrying={activity.isFetching}
      onRetry={activity.refetch}
    />
  );

  // Where the "Refund needs deposit clearance" notification lands: first on the page, and only while a
  // refund is waiting for clearance.
  const refundClearance =
    propertyId && can("refund_verification") ? (
      <RefundApprovalList propertyId={propertyId} clearanceOnly />
    ) : null;

  // Desktop (lg+): the Complaints / Allocations / Attendance anatomy — full shell
  // width, a modest greeting row, a KPI row of reference tiles, then a main column
  // (priorities + KYC queue) beside a 400px side column from 2xl. Rendered instead
  // of (not next to) the phone tree, so nothing mounts or fetches twice.
  if (isDesktop) {
    return (
      <WardenScreen title="Daily Brief" width="wide">
        <BriefGreeting variant="inline" />

        {scopeError || hasNoProperty ? (
          <>
            {scopeError ? (
              scopeErrorState
            ) : (
              <Card className="flex items-center gap-3.5 rounded-2xl border-border/80 p-4 shadow-card-ambient">
                <span
                  aria-hidden="true"
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"
                >
                  <Building2 className="h-6 w-6" />
                </span>
                <p className="text-sm text-muted-foreground">
                  No property is assigned to your account yet — contact your Hostel Admin.
                </p>
              </Card>
            )}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
              <BriefQuickAccess variant="card" />
              {/* Not property-scoped (KYC is RLS-scoped only): keep them reachable, as before. */}
              <MessMenuLinkCard variant="card" />
            </div>
            <KycApprovalQueueCard />
          </>
        ) : (
          <>
            {refundClearance}
            {/* Sized by the content width (not the viewport): 2-up, 3-up, then all six in one row. */}
            <section aria-label="Today at a glance" className="@container">
              <div className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2 @[30rem]:gap-4 @[48rem]:grid-cols-3 @[94rem]:grid-cols-6">
                {kpis.map((k) => (
                  <BriefKpiTile
                    key={k.label}
                    icon={k.icon}
                    tone={k.tone}
                    label={k.label}
                    value={k.value}
                    caption={k.caption}
                    link={k.link}
                    isLoading={k.isLoading}
                    isError={k.isError}
                    onRetry={k.onRetry}
                  />
                ))}
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
              <div className="flex min-w-0 flex-col gap-4">
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {gatePassesPanel("card")}
                  {complaintsPanel("card")}
                </div>
                <KycApprovalQueueCard />
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-1 2xl:self-start">
                <div className="md:col-span-2 2xl:col-span-1">
                  <MessMenuLinkCard variant="card" />
                </div>
                <BriefQuickAccess variant="card" />
                {activityPanel("card")}
              </div>
            </div>
          </>
        )}
      </WardenScreen>
    );
  }

  // Phones / tablets (below lg): unchanged.
  return (
    <WardenScreen title="Daily Brief" className="space-y-6">
      <BriefGreeting />

      {scopeError || hasNoProperty ? (
        <>
          {scopeError ? (
            scopeErrorState
          ) : (
            <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
              <IconTile icon={Building2} tone="muted" />
              <p className="text-sm text-muted-foreground">
                No property is assigned to your account yet — contact your Hostel Admin.
              </p>
            </div>
          )}
          <BriefQuickAccess />
          {/* Not property-scoped (KYC is RLS-scoped only): keep them reachable, as before. */}
          <MessMenuLinkCard />
          <KycApprovalQueueCard />
        </>
      ) : (
        <>
          {refundClearance}
          <section aria-label="Today at a glance">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4 2xl:grid-cols-6">
              {kpis.map((k) => (
                <BriefStatTile key={k.label} {...k} />
              ))}
            </div>
          </section>

          {/* Phones/tablets: right under the KPIs, where the hamburger's links used to be one tap away. */}
          <BriefQuickAccess className="lg:hidden" />

          <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
            <div className="min-w-0 space-y-6 lg:col-span-2">
              <section aria-labelledby={prioritiesId} className="space-y-4">
                <SectionTitle id={prioritiesId} title="Today's priorities" />
                {gatePassesPanel("soft")}
                {complaintsPanel("soft")}
                <MessMenuLinkCard />
              </section>
              {/* Own block (not inside the h2 section above): the card renders its own h2.
                  Phones get the compact list card from the Students screen (3 per page,
                  approve/reject in place): the desktop queue is a 640px-min table whose
                  centred empty/loading rows sat off-screen, leaving a tall blank card. */}
              {tenantId && propertyId ? (
                <KycApprovalsCard
                  tenantId={tenantId}
                  propertyId={propertyId}
                  // Any warden assigned to the property may decide (warden_can_write_scope),
                  // as in wardenStudentsPermissions; the RPC re-checks.
                  canReview
                />
              ) : (
                <Skeleton className="h-40 rounded-2xl" />
              )}
            </div>

            <div className="min-w-0 space-y-6">{activityPanel("soft")}</div>
          </div>
        </>
      )}
    </WardenScreen>
  );
}
