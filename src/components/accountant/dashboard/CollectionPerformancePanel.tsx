import { Link } from "@tanstack/react-router";
import { ChevronRight, Gauge, Percent, RotateCw, Timer } from "lucide-react";

import { IconTile } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { BriefPanel, type BriefPanelVariant } from "@/components/warden/brief/BriefPanel";

export interface CollectionPerformancePanelProps {
  /**
   * Days Sales Outstanding (owed now ÷ billed in the last 90 days × 90); null =
   * nothing billed (when not loading and not errored).
   */
  dsoDays: number | null;
  collectionRatePct: number;
  isDsoLoading: boolean;
  /** The 90-day billing query failed: show "—" + retry, never "Nothing billed". */
  isDsoError: boolean;
  isDsoRetrying: boolean;
  onDsoRetry: () => void;
  isRateLoading: boolean;
  /** Shows "View full report" (only when the accountant may open Reports). */
  canOpenReports: boolean;
  as?: "h2" | "h3";
  /** "soft" = phone/tablet card (default); "card" = desktop shadcn Card. */
  variant?: BriefPanelVariant;
  className?: string;
}

/**
 * DSO & collection-rate card (same figures and formulas as the previous
 * dashboard card): DSO in days and the all-time collection rate with a bar.
 */
export function CollectionPerformancePanel({
  dsoDays,
  collectionRatePct,
  isDsoLoading,
  isDsoError,
  isDsoRetrying,
  onDsoRetry,
  isRateLoading,
  canOpenReports,
  as = "h2",
  variant = "soft",
  className,
}: CollectionPerformancePanelProps) {
  const rate = Math.min(100, Math.max(0, collectionRatePct));

  return (
    <BriefPanel
      icon={Gauge}
      tone="violet"
      title="Collection performance"
      as={as}
      description="DSO and collection rate"
      variant={variant}
      className={className}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <IconTile icon={Timer} tone="violet" size="sm" />
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Days Sales Outstanding (last 90 days)</p>
            {isDsoLoading ? (
              <Skeleton className="mt-1 h-6 w-14" />
            ) : isDsoError ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <p className="font-display text-xl font-bold text-muted-foreground">
                  <span aria-hidden="true">—</span>
                  <span className="sr-only">unavailable</span>
                </p>
                <button
                  type="button"
                  onClick={onDsoRetry}
                  disabled={isDsoRetrying}
                  className="relative inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive transition-colors after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <RotateCw
                    className={isDsoRetrying ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
                    aria-hidden="true"
                  />
                  Retry
                  <span className="sr-only"> loading Days Sales Outstanding</span>
                </button>
              </div>
            ) : (
              <p
                className="font-display text-xl font-bold tabular-nums text-foreground"
                title="What is owed now, divided by what was billed in the last 90 days, times 90"
              >
                {dsoDays === null ? "—" : `${dsoDays.toLocaleString("en-IN")} days`}
              </p>
            )}
            {isDsoError && !isDsoLoading ? (
              <p className="text-xs text-muted-foreground">Couldn&apos;t load the last 90 days</p>
            ) : !isDsoLoading && dsoDays === null ? (
              <p className="text-xs text-muted-foreground">Nothing billed in 90 days</p>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Percent className="h-3.5 w-3.5" aria-hidden="true" />
              Collection rate
            </span>
            {isRateLoading ? (
              <Skeleton className="h-4 w-12" />
            ) : (
              <span className="font-semibold tabular-nums text-success">
                {`${collectionRatePct.toFixed(1)}%`}
              </span>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className="h-full rounded-full bg-success"
              style={{ width: `${isRateLoading ? 0 : rate}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">Collected of billed, net of refunds</p>
        </div>

        {canOpenReports ? (
          <Link
            to="/accountant/reports"
            className="flex min-h-10 w-full items-center justify-center gap-1 rounded-xl border border-border bg-card px-3 text-sm font-medium text-primary transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            View full report <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </BriefPanel>
  );
}
