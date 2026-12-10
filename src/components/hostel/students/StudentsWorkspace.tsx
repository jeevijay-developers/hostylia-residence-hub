import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BedDouble,
  Bell,
  ClipboardCheck,
  DoorOpen,
  Link2,
  Upload,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { usePageChrome } from "@/components/dashboard/PageChromeContext";
import { KpiTile } from "@/components/hostel/overview/KpiTile";
import { KycApprovalsCard } from "@/components/hostel/students/KycApprovalsCard";
import { MoveOutNoticesCard } from "@/components/hostel/students/MoveOutNoticesCard";
import { RecentActivityStrip } from "@/components/hostel/students/RecentActivityStrip";
import { StudentFormDialog } from "@/components/hostel/students/StudentFormDialog";
import { lazyChart } from "@/components/charts/lazy-chart";
import { StudentsDirectoryCard } from "@/components/hostel/students/StudentsDirectoryCard";
import { StudentBulkImportModal } from "@/components/students/StudentBulkImportModal";
import { Button } from "@/components/ui/button";
import {
  invalidateStudentsTab,
  useStudentCounts,
  type StudentDataSource,
  type StudentFilter,
} from "@/lib/property-students";
import { useStudentsRealtime } from "@/lib/student-realtime";
import type { StudentsArea, StudentsPermissions } from "@/lib/students-access";
import { cn } from "@/lib/utils";

// Charts load after the page renders (see lazyChart): the chart library stays out of this page's bundle.
const StudentStatusCard = lazyChart(
  () => import("@/components/hostel/students/StudentStatusCard").then((m) => m.StudentStatusCard),
  300,
);

export interface StudentsWorkspaceProps {
  tenantId: string;
  propertyId: string;
  propertySlug: string;
  isPropertyActive: boolean;
  /** App section it's rendered in: decides where student / move-out / allocation links go. */
  area: StudentsArea;
  /** What the signed-in staff member may do here (UI only; every action is re-checked server-side). */
  permissions: StudentsPermissions;
  /** Directory status chip to start on (e.g. a `?status=NOTICE_GIVEN` deep link). */
  initialFilter?: StudentFilter;
  /** Rendered next to the title, e.g. a property picker on /admin/students. */
  headerExtra?: ReactNode;
}

/**
 * The students workspace for one property: admissions actions, lifecycle KPIs,
 * the students directory with row actions, status breakdown, pending KYC,
 * move-out notices and the latest student activity. Shared by the property
 * Students tab, /admin/students, /warden/students and /accountant/students.
 */
export function StudentsWorkspace({
  tenantId,
  propertyId,
  propertySlug,
  isPropertyActive,
  area,
  permissions,
  initialFilter,
  headerExtra,
}: StudentsWorkspaceProps) {
  const qc = useQueryClient();
  const { hideTitle } = usePageChrome();
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // S3 / B25: an Accountant without a student key reads the finance directory (no contact details,
  // no guardians); everyone else, including an Accountant granted a student key, reads the table.
  const source: StudentDataSource =
    area === "accountant" && !permissions.canOpenDetail ? "finance" : "table";
  const countsQ = useStudentCounts(propertyId, source);
  useStudentsRealtime(propertyId);

  const counts = countsQ.data;
  // null renders as "—" in KpiTile: a failed count is never shown as 0.
  const kpi = (pick: (c: NonNullable<typeof counts>) => number) =>
    counts ? pick(counts) : countsQ.isError ? null : 0;
  const refresh = () => invalidateStudentsTab(qc, propertyId);

  const shareAdmissionLink = async () => {
    const url = `${window.location.origin}/apply/${propertySlug}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Admission link copied — share it with applicants via WhatsApp/SMS.");
    } catch {
      toast.error(`Couldn't copy automatically. The link is ${url}`);
    }
  };

  // Under a shell that shows the screen title in its top bar (Warden), the
  // buttons stretch to share full rows on phones; elsewhere they look as before.
  const actionClass = cn("h-10 rounded-xl lg:h-9", hideTitle && "max-sm:grow");
  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        className={actionClass}
        onClick={shareAdmissionLink}
        disabled={!isPropertyActive}
        title={
          isPropertyActive
            ? "Copy the public admission form link"
            : "The admission form only works while the property is active"
        }
      >
        <Link2 className="h-4 w-4" aria-hidden="true" /> Share public form
      </Button>
      {permissions.canImport ? (
        <Button variant="outline" className={actionClass} onClick={() => setImportOpen(true)}>
          <Upload className="h-4 w-4" aria-hidden="true" /> Bulk import
        </Button>
      ) : null}
      {permissions.canCreate ? (
        <Button className={actionClass} onClick={() => setAddOpen(true)}>
          <UserPlus className="h-4 w-4" aria-hidden="true" /> Add student
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {hideTitle ? (
        // The top bar shows "Students": keep one sr-only <h1> plus the actions row.
        <>
          <h1 className="sr-only">Students</h1>
          <div
            className={cn(
              "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between",
              // Only the actions: keep them right-aligned like the other Warden headers.
              !headerExtra && "lg:justify-end",
            )}
          >
            {headerExtra ? <div className="min-w-0">{headerExtra}</div> : null}
            {actions}
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
                Students
              </h2>
              <p className="text-sm text-muted-foreground">
                Manage admissions, active students, KYC and move-outs
              </p>
            </div>
            {headerExtra}
          </div>
          {actions}
        </div>
      )}

      {/* Phones: one swipeable row of KPIs (the directory filter also shows each count). */}
      <div className="flex snap-x gap-3 overflow-x-auto pb-1 [scrollbar-width:none] sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:pb-0 lg:grid-cols-3 2xl:grid-cols-5 *:max-sm:w-60 *:max-sm:shrink-0 *:max-sm:snap-start">
        <KpiTile
          icon={Users}
          label="Total students"
          value={kpi((c) => c.total)}
          isLoading={countsQ.isLoading}
          caption="Every status, archived excluded"
        />
        <KpiTile
          icon={BedDouble}
          label="Active"
          value={kpi((c) => c.active)}
          isLoading={countsQ.isLoading}
          caption="Living here now"
        />
        <KpiTile
          icon={ClipboardCheck}
          label="Applicants"
          value={kpi((c) => c.applicant + c.verified)}
          isLoading={countsQ.isLoading}
          caption={
            counts ? `${counts.verified.toLocaleString("en-IN")} verified` : "Waiting to move in"
          }
        />
        <KpiTile
          icon={Bell}
          label="Notice given"
          value={kpi((c) => c.noticeGiven)}
          isLoading={countsQ.isLoading}
          caption="Leaving soon"
        />
        <KpiTile
          icon={DoorOpen}
          label="Moved out"
          value={kpi((c) => c.movedOut)}
          isLoading={countsQ.isLoading}
          caption="Past students"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <StudentsDirectoryCard
          tenantId={tenantId}
          propertyId={propertyId}
          area={area}
          permissions={permissions}
          counts={counts}
          initialFilter={initialFilter}
          source={source}
        />
        <div
          className={cn(
            "grid grid-cols-1 content-start gap-4 md:grid-cols-2 2xl:grid-cols-1",
            permissions.canViewKyc ? "xl:grid-cols-3" : "xl:grid-cols-2",
          )}
        >
          <StudentStatusCard
            counts={counts}
            isLoading={countsQ.isLoading}
            isError={countsQ.isError}
          />
          {/* Hidden where the caller can't read student KYC documents (it would only look empty). */}
          {permissions.canViewKyc ? (
            <KycApprovalsCard
              tenantId={tenantId}
              propertyId={propertyId}
              canReview={permissions.canReviewKyc}
            />
          ) : null}
          <MoveOutNoticesCard
            tenantId={tenantId}
            propertyId={propertyId}
            area={area}
            canMoveOut={permissions.canMoveOut}
            canOpenDetail={permissions.canOpenDetail}
          />
        </div>
      </div>

      <RecentActivityStrip propertyId={propertyId} source={source} />

      {permissions.canCreate ? (
        <StudentFormDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          mode="add"
          tenantId={tenantId}
          propertyId={propertyId}
          permissions={permissions}
          onDone={refresh}
        />
      ) : null}
      {permissions.canImport ? (
        <StudentBulkImportModal
          open={importOpen}
          onOpenChange={setImportOpen}
          tenantId={tenantId}
          propertyId={propertyId}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}
