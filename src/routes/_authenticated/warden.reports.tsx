import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  BedDouble,
  Building2,
  CalendarCheck,
  MessageSquareWarning,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import {
  AttendanceReportPanel,
  OccupancyReportPanel,
  SlaComplianceReportPanel,
} from "@/components/reports/panels";
import { IconTile, SegmentedTabs, softCardClasses } from "@/components/student/ui";
import { useIsDesktopBrief } from "@/components/warden/brief/useIsDesktopBrief";
import { WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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

const REPORT_VIEWS: { value: ReportView; label: string; icon: LucideIcon }[] = [
  { value: "sla", label: "Complaint SLA", icon: MessageSquareWarning },
  { value: "occupancy", label: "Occupancy", icon: BedDouble },
  { value: "attendance", label: "Attendance", icon: CalendarCheck },
];

function isReportView(v: string): v is ReportView {
  return REPORT_VIEWS.some((r) => r.value === v);
}

/** The active report — the same panels and props on every layout. */
function ReportPanel({ propertyId, view }: { propertyId: string; view: ReportView }) {
  return view === "sla" ? (
    <SlaComplianceReportPanel propertyId={propertyId} showExport={false} />
  ) : view === "occupancy" ? (
    <OccupancyReportPanel propertyId={propertyId} showExport={false} />
  ) : (
    <AttendanceReportPanel propertyId={propertyId} />
  );
}

function WardenReportsPage() {
  const { propertyId, isLoading } = useWardenPermissions();
  const [view, setView] = useState<ReportView>("sla");
  // lg+ renders the admin-style tab bar (shadcn Tabs, as in ReportsTabs) instead of the
  // phone SegmentedTabs. Branching (not CSS hiding) keeps exactly one panel mounted.
  const isDesktop = useIsDesktopBrief();

  return (
    <WardenScreen title="Reports" width="wide">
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
      ) : isDesktop ? (
        // Controlled so the chosen report survives a resize across lg; Radix mounts only the
        // active TabsContent, so a report's queries run only when it is opened.
        <Tabs
          value={view}
          onValueChange={(v) => {
            if (isReportView(v)) setView(v);
          }}
          className="min-w-0 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 overflow-x-auto [scrollbar-width:none]">
              <TabsList className="h-auto gap-1 rounded-xl p-1" aria-label="Choose a report">
                {REPORT_VIEWS.map((r) => {
                  const Icon = r.icon;
                  return (
                    <TabsTrigger
                      key={r.value}
                      value={r.value}
                      className="gap-1.5 rounded-lg px-3 py-1.5 data-[state=active]:text-primary"
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {r.label}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
            </div>
            <span className="ml-auto inline-flex h-10 items-center gap-2 rounded-xl border border-border/80 bg-card px-3 text-sm text-muted-foreground shadow-card-ambient">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              Your assigned scope
            </span>
          </div>
          {REPORT_VIEWS.map((r) => (
            <TabsContent key={r.value} value={r.value} className="mt-0 min-w-0">
              <ReportPanel key={propertyId} propertyId={propertyId} view={r.value} />
            </TabsContent>
          ))}
        </Tabs>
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
            <ReportPanel propertyId={propertyId} view={view} />
          </div>
        </>
      )}
    </WardenScreen>
  );
}
