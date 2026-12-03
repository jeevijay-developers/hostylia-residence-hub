import { useState } from "react";
import { Building2 } from "lucide-react";

import { AccountantScreen } from "@/components/accountant/ui";
import { CollectionsAgingPanel } from "@/components/reports/CollectionsAgingPanel";
import { OccupancyReportPanel } from "@/components/reports/panels";
import { IconTile, SegmentedTabs, softCardClasses } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountantProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";

type ReportView = "collections" | "occupancy";

const REPORT_VIEWS: { value: ReportView; label: string }[] = [
  { value: "collections", label: "Collections & aging" },
  { value: "occupancy", label: "Occupancy" },
];

/**
 * Accountant reports: collections & aging plus a revenue-relevant occupancy
 * view (no SLA / bed-level operational detail, per Phase 4 RLS scoping) — the
 * same two panels, exports and defaults as before, laid out like the Warden's
 * Reports screen: no visible title (sr-only h1 via AccountantScreen; the top
 * bar shows "Reports"), a pill switcher instead of the tab bar, and two-up KPI
 * tiles on phones. Collections uses the same database-aggregated report as the
 * Admin (fn_collection_report / fn_aging_*), run with the caller's own rights —
 * refund-netted and never cut off by a row limit. The overdue tile isn't a link
 * here: the Accountant's invoice list has no "overdue in this period" view.
 */
export function AccountantReportsScreen() {
  const role = useResolvedRole();
  const { propertyId, isLoading: propertyLoading } = useAccountantProperty();
  // While the role is still resolving the property query hasn't started yet — keep the
  // skeleton up instead of flashing "No property assigned".
  const isLoading = role.isLoading || propertyLoading;
  const [view, setView] = useState<ReportView>("collections");

  return (
    <AccountantScreen title="Reports">
      {isLoading ? (
        <div className="space-y-5" aria-busy="true">
          <span className="sr-only">Loading reports</span>
          <Skeleton className="h-12 w-full rounded-2xl sm:max-w-md" />
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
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
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">No property assigned yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Contact your Hostel Admin to get access to a property&apos;s reports.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Only the active report is mounted, so its queries run only when it is opened
              (same behaviour as the shared ReportsTabs used before). */}
          <SegmentedTabs
            label="Choose a report"
            value={view}
            onValueChange={setView}
            items={REPORT_VIEWS}
            className="sm:max-w-md"
          />
          <div key={`${propertyId}-${view}`} className="min-w-0">
            {view === "collections" ? (
              <CollectionsAgingPanel propertyId={propertyId} kpiGridClassName="grid-cols-2" />
            ) : (
              <OccupancyReportPanel propertyId={propertyId} kpiGridClassName="grid-cols-2" />
            )}
          </div>
        </>
      )}
    </AccountantScreen>
  );
}
