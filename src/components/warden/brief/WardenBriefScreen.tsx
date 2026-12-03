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

import { KycApprovalsCard } from "@/components/hostel/students/KycApprovalsCard";
import { KycApprovalQueueCard } from "@/components/students/KycApprovalQueue";
import { Skeleton } from "@/components/ui/skeleton";
import { IconTile, SectionTitle, softCardClasses } from "@/components/student/ui";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { useComplaints } from "@/lib/complaint";
import { useAttendance, useGatePasses, useStudentsInProperty, useVisitors } from "@/lib/ops";
import { useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { useRecentActivity } from "@/lib/warden-activity";
import { cn } from "@/lib/utils";
import { BriefGreeting } from "./BriefGreeting";
import { BriefQuickAccess } from "./BriefQuickAccess";
import { BriefRecentActivity } from "./BriefRecentActivity";
import { BriefStatTile } from "./BriefStatTile";
import { MessMenuLinkCard } from "./MessMenuLinkCard";
import { PendingComplaintsPanel } from "./PendingComplaintsPanel";
import { PendingGatePassesPanel } from "./PendingGatePassesPanel";
import { useIsDesktopBrief } from "./useIsDesktopBrief";

const PENDING_COMPLAINT_STATUSES = [
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "WAITING_FOR_STUDENT",
  "REOPENED",
];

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
 */
export function WardenBriefScreen() {
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const tenantId = role.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const prioritiesId = useId();
  const isDesktop = useIsDesktopBrief();

  const studentsQ = useStudentsInProperty(propertyId, { page: 0, pageSize: 1 });
  const studentTotal = studentsQ.data?.total ?? 0;
  const attendanceQ = useAttendance(propertyId, today);
  const complaintsQ = useComplaints({ propertyId });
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

  const pendingComplaints = useMemo(
    () =>
      (complaintsQ.data ?? [])
        .filter((c) => PENDING_COMPLAINT_STATUSES.includes(c.status))
        .sort((a, b) => new Date(a.sla_due_at).getTime() - new Date(b.sla_due_at).getTime()),
    [complaintsQ.data],
  );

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

  return (
    <WardenScreen title="Daily Brief" className="space-y-6">
      <BriefGreeting />

      {scopeError || hasNoProperty ? (
        <>
          {scopeError ? (
            <WardenErrorState
              title="Couldn't load your property"
              onRetry={() => {
                if (role.isError) void role.refetch();
                if (propQ.isError) void propQ.refetch();
              }}
              isRetrying={role.isFetching || propQ.isFetching}
            />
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
          <section aria-label="Today at a glance">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4 2xl:grid-cols-6">
              <BriefStatTile
                icon={Users}
                tone="info"
                label="Active Students"
                value={studentTotal}
                caption="Registered"
                captionIcon={UserCheck}
                link={{ to: "/warden/students", search: { status: "ACTIVE" } }}
                isLoading={scopeLoading || studentsQ.isLoading}
                isError={studentsQ.isError}
                onRetry={() => void studentsQ.refetch()}
              />
              <BriefStatTile
                icon={UserCheck}
                tone="success"
                label="Present"
                value={attendanceCounts.PRESENT}
                caption="Today"
                captionIcon={CircleCheck}
                link={{ to: "/warden/attendance", search: { status: "PRESENT" } }}
                isLoading={scopeLoading || studentsQ.isLoading || attendanceQ.isLoading}
                isError={studentsQ.isError || attendanceQ.isError}
                onRetry={() => {
                  if (studentsQ.isError) void studentsQ.refetch();
                  if (attendanceQ.isError) void attendanceQ.refetch();
                }}
              />
              <BriefStatTile
                icon={UserX}
                tone="danger"
                label="Absent"
                value={attendanceCounts.ABSENT}
                caption="Today"
                captionIcon={CircleX}
                link={{ to: "/warden/attendance", search: { status: "ABSENT" } }}
                isLoading={scopeLoading || attendanceQ.isLoading}
                isError={attendanceQ.isError}
                onRetry={() => void attendanceQ.refetch()}
              />
              <BriefStatTile
                icon={MessageSquareWarning}
                tone="warning"
                label="Pending Complaints"
                value={pendingComplaints.length}
                caption="To resolve"
                captionIcon={Clock}
                link={{ to: "/warden/complaints", search: { status: "PENDING" } }}
                isLoading={scopeLoading || complaintsQ.isLoading}
                isError={complaintsQ.isError}
                onRetry={() => void complaintsQ.refetch()}
              />
              <BriefStatTile
                icon={DoorOpen}
                tone="primary"
                label="Pending Gate Pass"
                value={gatePassesQ.data?.length ?? 0}
                caption="Awaiting approval"
                captionIcon={Hourglass}
                link={{ to: "/warden/gate" }}
                isLoading={scopeLoading || gatePassesQ.isLoading}
                isError={gatePassesQ.isError}
                onRetry={() => void gatePassesQ.refetch()}
              />
              <BriefStatTile
                icon={UserPlus}
                tone="violet"
                label="Visitors Today"
                value={visitorsToday.length}
                caption="Expected or in"
                captionIcon={CalendarClock}
                link={{ to: "/warden/gate", search: { view: "visitors-today" } }}
                isLoading={scopeLoading || visitorsQ.isLoading}
                isError={visitorsQ.isError}
                onRetry={() => void visitorsQ.refetch()}
              />
            </div>
          </section>

          {/* Phones/tablets: right under the KPIs, where the hamburger's links used to be one tap away. */}
          <BriefQuickAccess className="lg:hidden" />

          <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
            <div className="min-w-0 space-y-6 lg:col-span-2">
              <section aria-labelledby={prioritiesId} className="space-y-4">
                <SectionTitle id={prioritiesId} title="Today's priorities" />
                <PendingGatePassesPanel
                  passes={gatePassesQ.data ?? []}
                  isLoading={scopeLoading || gatePassesQ.isLoading}
                  isError={gatePassesQ.isError}
                  isRetrying={gatePassesQ.isFetching}
                  onRetry={() => void gatePassesQ.refetch()}
                />
                <PendingComplaintsPanel
                  complaints={pendingComplaints}
                  isLoading={scopeLoading || complaintsQ.isLoading}
                  isError={complaintsQ.isError}
                  isRetrying={complaintsQ.isFetching}
                  onRetry={() => void complaintsQ.refetch()}
                />
                <MessMenuLinkCard />
              </section>
              {/* Own block (not inside the h2 section above): the card renders its own h2.
                  Phones get the compact list card from the Students screen (3 per page,
                  approve/reject in place): the desktop queue is a 640px-min table whose
                  centred empty/loading rows sat off-screen, leaving a tall blank card. */}
              {isDesktop ? (
                <KycApprovalQueueCard />
              ) : tenantId && propertyId ? (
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

            <div className="min-w-0 space-y-6">
              {/* 1/3-width column: 2 columns until 2xl so labels never break mid-word. */}
              <BriefQuickAccess
                className="hidden lg:block"
                gridClassName="lg:grid-cols-2 2xl:grid-cols-3"
              />
              <BriefRecentActivity
                items={activity.items}
                isLoading={scopeLoading || activity.isLoading}
                isError={activity.isError}
                isRetrying={activity.isFetching}
                onRetry={activity.refetch}
              />
            </div>
          </div>
        </>
      )}
    </WardenScreen>
  );
}
