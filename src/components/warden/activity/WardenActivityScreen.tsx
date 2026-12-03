import { useMemo, useState } from "react";
import { Building2, Clock, SearchX } from "lucide-react";

import { IconTile, SegmentedTabs, softCardClasses } from "@/components/student/ui";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { useRecentActivity } from "@/lib/warden-activity";
import { cn } from "@/lib/utils";
import { ActivityTimeline } from "./ActivityTimeline";
import { activityMeta, type ActivityCategory } from "./activity-meta";

type ActivityFilter = "all" | Exclude<ActivityCategory, "other">;

const FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "attendance", label: "Attendance" },
  { value: "complaints", label: "Complaints" },
  { value: "gate", label: "Gate" },
  { value: "mess", label: "Mess" },
];

/**
 * /warden/activity — today's full activity feed (the Daily Brief shows the
 * newest five). Same `useRecentActivity` assembly as the brief, rendered as a
 * timeline with a client-side type filter over the already-loaded items. The
 * top bar carries the title and the back arrow to the brief.
 */
export function WardenActivityScreen() {
  const role = useResolvedRole();
  const propQ = useMyStaffProperty(role.data?.userId, undefined, role.data?.tenantId);
  const propertyId = propQ.data ?? null;
  const activity = useRecentActivity(propertyId);
  const { items, isLoading } = activity;
  const [filter, setFilter] = useState<ActivityFilter>("all");

  const counts = useMemo(() => {
    const out: Record<ActivityFilter, number> = {
      all: items.length,
      attendance: 0,
      complaints: 0,
      gate: 0,
      mess: 0,
    };
    for (const item of items) {
      const category = activityMeta(item.type).category;
      if (category !== "other") out[category] += 1;
    }
    return out;
  }, [items]);

  const visible = useMemo(
    () =>
      filter === "all" ? items : items.filter((i) => activityMeta(i.type).category === filter),
    [items, filter],
  );

  const scopeLoading = role.isLoading || (!!role.data?.userId && propQ.isLoading);
  const scopeError = role.isError || propQ.isError;
  // Same scope handling as the Daily Brief: a failed lookup or a missing property
  // must not masquerade as "No activity yet today".
  const hasNoProperty = !scopeLoading && !scopeError && !propertyId;
  const isResolving = scopeLoading || isLoading;

  return (
    <WardenScreen title="Recent Activity" className="max-w-3xl">
      {scopeError ? (
        <WardenErrorState
          title="Couldn't load your property"
          onRetry={() => {
            if (role.isError) void role.refetch();
            if (propQ.isError) void propQ.refetch();
          }}
          isRetrying={role.isFetching || propQ.isFetching}
        />
      ) : hasNoProperty ? (
        <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
          <IconTile icon={Building2} tone="muted" />
          <p className="text-sm text-muted-foreground">
            No property is assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      ) : isResolving ? (
        <div className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")} aria-busy="true">
          <span className="sr-only">Loading activity</span>
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2 pt-1">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            </div>
          ))}
        </div>
      ) : activity.isError ? (
        <WardenErrorState
          title="Couldn't load today's activity"
          onRetry={activity.refetch}
          isRetrying={activity.isFetching}
        />
      ) : items.length === 0 ? (
        <div
          className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}
        >
          <IconTile icon={Clock} tone="muted" size="lg" shape="circle" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">No activity yet today</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Attendance, complaint updates, gate passes and menu publishes will show up here as
              they happen.
            </p>
          </div>
        </div>
      ) : (
        <>
          <SegmentedTabs
            label="Filter activity by type"
            value={filter}
            onValueChange={setFilter}
            countsFrom="sm"
            items={FILTERS.map((f) => ({ ...f, count: counts[f.value] }))}
          />
          <section aria-label="Activity timeline" className={cn(softCardClasses, "p-4 sm:p-5")}>
            {visible.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-6 text-center">
                <IconTile icon={SearchX} tone="muted" shape="circle" />
                <p className="text-sm text-muted-foreground">No activity of this type today.</p>
              </div>
            ) : (
              <ActivityTimeline items={visible} />
            )}
          </section>
        </>
      )}
    </WardenScreen>
  );
}
