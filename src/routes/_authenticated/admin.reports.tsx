import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  BarChart3,
  BedDouble,
  CalendarCheck,
  ChartColumn,
  MessageSquareWarning,
} from "lucide-react";

import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { CollectionsAgingPanel } from "@/components/reports/CollectionsAgingPanel";
import {
  AttendanceReportPanel,
  OccupancyReportPanel,
  SlaComplianceReportPanel,
} from "@/components/reports/panels";
import { ReportsTabs } from "@/components/reports/ReportsTabs";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/reports")({
  head: () => ({ meta: [{ title: "Reports — Hostylia" }] }),
  component: AdminReportsPage,
});

function AdminReportsPage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  const navigate = useNavigate();

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={ChartColumn}
        title="Reports"
        description="Occupancy, collections, complaint SLAs and attendance for this property"
      />
      {!propertyId ? (
        <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
          Choose a property from the sidebar first.
        </p>
      ) : (
        <ReportsTabs
          key={propertyId}
          tabs={[
            {
              value: "occupancy",
              label: "Occupancy",
              icon: BedDouble,
              content: <OccupancyReportPanel propertyId={propertyId} showPropertyTotal />,
            },
            {
              value: "collections",
              label: "Collections & aging",
              icon: BarChart3,
              content: (
                <CollectionsAgingPanel
                  propertyId={propertyId}
                  onOpenOverdue={(range) =>
                    navigate({
                      to: "/admin/finance/invoices",
                      search: { scope: "overdue", from: range.from, to: range.to },
                    })
                  }
                />
              ),
            },
            {
              value: "sla",
              label: "Complaint SLA",
              icon: MessageSquareWarning,
              content: <SlaComplianceReportPanel propertyId={propertyId} />,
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
