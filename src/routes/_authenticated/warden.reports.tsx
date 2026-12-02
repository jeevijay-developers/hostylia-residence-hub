import { createFileRoute } from "@tanstack/react-router";
import { BedDouble, CalendarCheck, ChartColumn, MessageSquareWarning } from "lucide-react";

import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import {
  AttendanceReportPanel,
  OccupancyReportPanel,
  SlaComplianceReportPanel,
} from "@/components/reports/panels";
import { ReportsTabs } from "@/components/reports/ReportsTabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenPermissions } from "@/lib/staff-scope";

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

function WardenReportsPage() {
  const { propertyId, isLoading } = useWardenPermissions();

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={ChartColumn}
        title="Reports"
        description="Complaint SLAs, occupancy and attendance for your property"
      />
      {isLoading ? (
        <Skeleton className="h-64 w-full rounded-2xl" />
      ) : !propertyId ? (
        <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
          No assigned property scope yet. Ask your admin to assign a block or property.
        </p>
      ) : (
        <ReportsTabs
          key={propertyId}
          tabs={[
            {
              value: "sla",
              label: "Complaint SLA",
              icon: MessageSquareWarning,
              content: <SlaComplianceReportPanel propertyId={propertyId} showExport={false} />,
            },
            {
              value: "occupancy",
              label: "Occupancy",
              icon: BedDouble,
              content: <OccupancyReportPanel propertyId={propertyId} showExport={false} />,
            },
            {
              value: "attendance",
              label: "Attendance",
              icon: CalendarCheck,
              content: <AttendanceReportPanel propertyId={propertyId} />,
            },
          ]}
        />
      )}
    </div>
  );
}
