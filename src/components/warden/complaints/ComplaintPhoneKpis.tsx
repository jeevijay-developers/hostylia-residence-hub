import {
  CheckCircle2,
  RotateCw,
  Siren,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useComplaintStats } from "@/lib/property-complaints";
import { cn } from "@/lib/utils";

interface Kpi {
  key: string;
  icon: LucideIcon;
  tone: StudentTone;
  label: string;
  value: number | undefined;
}

/**
 * Compact 2x2 complaint numbers for phones (ComplaintsWorkspace `phoneKpis`).
 * Reads the same stats query as the workspace's KPI tiles (same key), so it adds
 * no request. A failed count shows "—" with one Retry, never a made-up 0.
 */
export function ComplaintPhoneKpis({ propertyId }: { propertyId: string }) {
  const statsQ = useComplaintStats(propertyId);
  const stats = statsQ.data;
  const items: Kpi[] = [
    {
      key: "open",
      icon: TriangleAlert,
      tone: "warning",
      label: "Open",
      value: stats?.unresolved,
    },
    {
      key: "progress",
      icon: Wrench,
      tone: "info",
      label: "In progress",
      value: stats?.inProgress,
    },
    {
      key: "resolved",
      icon: CheckCircle2,
      tone: "success",
      label: "Resolved this week",
      value: stats?.resolvedThisWeek,
    },
    {
      key: "sla",
      icon: Siren,
      tone: "danger",
      label: "SLA breached",
      value: stats?.slaBreached,
    },
  ];

  return (
    <section aria-label="Complaint numbers" className="space-y-2">
      <ul className="grid grid-cols-2 gap-2.5">
        {items.map((k) => (
          <li key={k.key} className={cn(softCardClasses, "flex items-center gap-2.5 p-3")}>
            <IconTile icon={k.icon} tone={k.tone} size="sm" />
            <div className="min-w-0">
              {statsQ.isLoading ? (
                <Skeleton className="h-6 w-10" />
              ) : (
                <p className="font-display text-xl font-bold leading-tight tabular-nums text-foreground">
                  {statsQ.isError || k.value === undefined ? (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">unavailable</span>
                    </>
                  ) : (
                    k.value.toLocaleString("en-IN")
                  )}
                </p>
              )}
              <p className="text-xs leading-snug text-muted-foreground">{k.label}</p>
            </div>
          </li>
        ))}
      </ul>
      {statsQ.isError ? (
        <button
          type="button"
          onClick={() => void statsQ.refetch()}
          disabled={statsQ.isFetching}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-medium text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          <RotateCw
            className={cn("h-4 w-4", statsQ.isFetching && "animate-spin")}
            aria-hidden="true"
          />
          Couldn&apos;t load the numbers · Try again
        </button>
      ) : null}
    </section>
  );
}
