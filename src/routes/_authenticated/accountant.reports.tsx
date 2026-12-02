import { createFileRoute } from "@tanstack/react-router";
import { BarChart3, BedDouble, ChartColumn } from "lucide-react";

import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { CollectionsAgingPanel } from "@/components/reports/CollectionsAgingPanel";
import { OccupancyReportPanel } from "@/components/reports/panels";
import { ReportsTabs } from "@/components/reports/ReportsTabs";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountantProperty } from "@/lib/staff-scope";

/**
 * Accountant reports: collections & aging plus a revenue-relevant occupancy view (no SLA /
 * bed-level operational detail, per Phase 4 RLS scoping). Collections uses the same database-
 * aggregated report as the Admin (fn_collection_report / fn_aging_*), which run with the caller's
 * own rights — refund-netted and never cut off by a row limit. The overdue tile isn't a link here:
 * the Accountant's invoice list has no "overdue in this period" view to open.
 */
export const Route = createFileRoute("/_authenticated/accountant/reports")({
  head: () => ({ meta: [{ title: "Reports — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="reports_view">
      <AccountantReportsPage />
    </StaffModuleGuard>
  ),
});

function AccountantReportsPage() {
  const { propertyId, isLoading } = useAccountantProperty();

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <ModulePageHeader
        icon={ChartColumn}
        title="Reports"
        description="Collections, aging and occupancy for your property"
      />
      {isLoading ? (
        <Skeleton className="h-64 w-full rounded-2xl" />
      ) : !propertyId ? (
        <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
          No property assigned to your account yet — contact your Hostel Admin.
        </p>
      ) : (
        <ReportsTabs
          key={propertyId}
          tabs={[
            {
              value: "collections",
              label: "Collections & aging",
              icon: BarChart3,
              content: <CollectionsAgingPanel propertyId={propertyId} />,
            },
            {
              value: "occupancy",
              label: "Occupancy",
              icon: BedDouble,
              content: <OccupancyReportPanel propertyId={propertyId} />,
            },
          ]}
        />
      )}
    </div>
  );
}
