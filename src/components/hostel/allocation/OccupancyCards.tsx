import { BedDouble, Building2, CheckCircle2, Circle, Layers, Wrench } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { occupancyPct, type OccupancyGroup } from "@/lib/allocation-overview";
import type { BedCounts } from "@/lib/rooms-beds";

const cardClass = "flex h-full flex-col rounded-2xl border-border/80 shadow-card-ambient";

/**
 * One horizontal bar per block — or per floor when the property has no blocks
 * (Tenant → Property → Block(optional) → Floor). Same occupancy rule as everywhere
 * else: occupied / (occupied + vacant).
 */
export function BlockOccupancyCard({
  groupBy,
  groups,
  isLoading,
  isError,
  hiddenCount = 0,
  onRetry,
}: {
  groupBy: "block" | "floor";
  groups: OccupancyGroup[];
  isLoading: boolean;
  isError: boolean;
  /** Floors left out of the card (only the first few are counted). */
  hiddenCount?: number;
  onRetry: () => void;
}) {
  const Icon = groupBy === "block" ? Building2 : Layers;
  return (
    <Card className={cardClass}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
          {groupBy === "block" ? "Block-wise Occupancy" : "Floor-wise Occupancy"}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {isLoading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-5 w-full" />
            ))}
          </div>
        ) : isError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-4 text-center">
            <p className="text-sm text-muted-foreground">We couldn't load occupancy.</p>
            <Button variant="outline" size="sm" className="rounded-xl" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : groups.length === 0 ? (
          <p className="flex flex-1 items-center justify-center py-6 text-sm text-muted-foreground">
            No {groupBy === "block" ? "blocks" : "floors"} with beds yet.
          </p>
        ) : (
          <>
            <ul className="max-h-56 space-y-4 overflow-y-auto pr-1">
              {groups.map((g) => {
                const usable = g.occupied + g.vacant;
                const pct = occupancyPct(g.occupied, g.vacant);
                return (
                  <li
                    key={g.id}
                    className="grid grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)_auto] items-center gap-3 text-sm"
                  >
                    <span className="truncate font-medium text-foreground" title={g.name}>
                      {g.name}
                    </span>
                    <div
                      className="h-2.5 overflow-hidden rounded-full bg-muted dark:bg-border"
                      role="progressbar"
                      aria-label={`${g.name} occupancy`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                    >
                      <div
                        className="h-full rounded-full bg-bed-occupied transition-[width]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span
                      className="whitespace-nowrap text-right tabular-nums"
                      title={`${g.occupied} occupied of ${usable} usable beds (${g.total} beds in total)`}
                    >
                      <span className="font-semibold text-foreground">{pct}%</span>{" "}
                      <span className="text-muted-foreground">
                        ({g.occupied} / {usable})
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-auto pt-4 text-xs text-muted-foreground">
              Occupied of usable beds — beds under maintenance or blocked are left out.
              {hiddenCount > 0 ? ` First ${groups.length} floors shown.` : ""}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const RADIUS = 60;
const STROKE = 14;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Donut of every bed: allocated / available (/ maintenance + blocked, when there are any). */
export function BedAllocationCard({
  totals,
  isLoading,
  isError,
  onRetry,
}: {
  totals: BedCounts | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const total = totals?.beds ?? 0;
  const unavailable = (totals?.maintenance ?? 0) + (totals?.blocked ?? 0);
  const share = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const segments = totals
    ? [
        {
          key: "allocated",
          label: "Allocated",
          value: totals.occupied,
          stroke: "stroke-bed-occupied",
          text: "text-bed-occupied dark:text-success",
          Icon: CheckCircle2,
        },
        {
          key: "available",
          label: "Available",
          value: totals.vacant,
          stroke: "stroke-bed-vacant",
          text: "text-bed-vacant",
          Icon: Circle,
        },
        ...(unavailable > 0
          ? [
              {
                key: "unavailable",
                label: "Maintenance / blocked",
                value: unavailable,
                stroke: "stroke-bed-maintenance",
                text: "text-bed-maintenance dark:text-warning",
                Icon: Wrench,
              },
            ]
          : []),
      ]
    : [];

  let offset = 0;
  return (
    <Card className={cardClass}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <BedDouble className="h-5 w-5 text-primary" aria-hidden="true" />
          Bed Allocation
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 items-center">
        {isLoading ? (
          <div className="flex w-full items-center gap-6">
            <Skeleton className="h-36 w-36 shrink-0 rounded-full" />
            <div className="flex-1 space-y-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
        ) : isError || !totals ? (
          <div className="flex w-full flex-col items-center gap-3 py-4 text-center">
            <p className="text-sm text-muted-foreground">We couldn't load bed counts.</p>
            <Button variant="outline" size="sm" className="rounded-xl" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="flex w-full flex-col items-center gap-5 sm:flex-row sm:gap-6">
            <div className="relative h-36 w-36 shrink-0">
              <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" aria-hidden="true">
                <circle
                  cx="80"
                  cy="80"
                  r={RADIUS}
                  fill="none"
                  strokeWidth={STROKE}
                  className="stroke-muted dark:stroke-border"
                />
                {total > 0 &&
                  segments.map((s) => {
                    const length = (s.value / total) * CIRCUMFERENCE;
                    const dash = (
                      <circle
                        key={s.key}
                        cx="80"
                        cy="80"
                        r={RADIUS}
                        fill="none"
                        strokeWidth={STROKE}
                        strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
                        strokeDashoffset={-offset}
                        className={s.stroke}
                      />
                    );
                    offset += length;
                    return s.value > 0 ? dash : null;
                  })}
              </svg>
              <div className="absolute inset-0 grid place-items-center text-center">
                <div>
                  <p className="font-display text-3xl font-semibold tabular-nums text-foreground">
                    {total.toLocaleString("en-IN")}
                  </p>
                  <p className="text-xs text-muted-foreground">Total Beds</p>
                </div>
              </div>
            </div>
            <ul className="w-full min-w-0 flex-1 space-y-3 text-sm">
              {segments.map((s) => (
                <li key={s.key} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2 text-foreground">
                    <s.Icon className={`h-4 w-4 shrink-0 ${s.text}`} aria-hidden="true" />
                    <span className="truncate">{s.label}</span>
                  </span>
                  <span className="whitespace-nowrap tabular-nums text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {s.value.toLocaleString("en-IN")}
                    </span>{" "}
                    ({share(s.value)}%)
                  </span>
                </li>
              ))}
              {total === 0 && (
                <li className="text-xs text-muted-foreground">No beds in this property yet.</li>
              )}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
