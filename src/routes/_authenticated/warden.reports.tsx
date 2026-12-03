import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Building2 } from "lucide-react";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import {
  AttendanceReportPanel,
  OccupancyReportPanel,
  SlaComplianceReportPanel,
} from "@/components/reports/panels";
import { IconTile, SegmentedTabs, softCardClasses } from "@/components/student/ui";
import { WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

/**
 * Warden reports — SLA compliance for their assigned scope and block/property occupancy. No
 * finance data (Occupancy/SLA export stays hidden — Warden has no export right on those rows of
 * PRD §7's matrix). Attendance export IS shown: PRD §7's "Reports & analytics" row grants Warden
 * "VX (assigned)" — View + Export scoped to their own assignment — separately from the raw
 * "Attendance" row (VCED, no X) that only governs the daily bulk-mark screen.
 */
export const Route = createFileRoute("/_authenticated/warden/reports")({
  head: () => ({ meta: [{ title: "Reports — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="reports_view">
      <WardenReportsPage />
    </StaffModuleGuard>
  ),
});

type ReportView = "sla" | "occupancy" | "attendance";

const REPORT_VIEWS: { value: ReportView; label: string }[] = [
  { value: "sla", label: "Complaint SLA" },
  { value: "occupancy", label: "Occupancy" },
  { value: "attendance", label: "Attendance" },
];

function WardenReportsPage() {
  const { propertyId, isLoading } = useWardenPermissions();
  const [view, setView] = useState<ReportView>("sla");

  return (
    <WardenScreen title="Reports">
      {isLoading ? (
        <div className="space-y-5" aria-busy="true">
          <span className="sr-only">Loading reports</span>
          <Skeleton className="h-12 w-full rounded-2xl" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      ) : !propertyId ? (
        <div
          className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}
        >
          <IconTile icon={Building2} tone="muted" size="lg" shape="circle" />
          <p className="max-w-sm text-sm text-muted-foreground">
            No assigned property scope yet. Ask your admin to assign a block or property.
          </p>
        </div>
      ) : (
        <>
          {/* Only the active report is mounted, so its queries run only when it is opened
              (same behaviour as the shared ReportsTabs). */}
          <SegmentedTabs
            label="Choose a report"
            value={view}
            onValueChange={setView}
            items={REPORT_VIEWS}
            className="sm:max-w-md"
          />
          <div key={`${propertyId}-${view}`} className="min-w-0">
            {view === "sla" ? (
              <SlaComplianceReportPanel propertyId={propertyId} showExport={false} />
            ) : view === "occupancy" ? (
              <OccupancyReportPanel propertyId={propertyId} showExport={false} />
            ) : (
              <AttendanceReportPanel propertyId={propertyId} />
            )}
          </div>
        </>
      )}
    </WardenScreen>
  );
}
