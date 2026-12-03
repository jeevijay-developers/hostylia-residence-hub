import { TrendingUp } from "lucide-react";

import { AccountantErrorState } from "@/components/accountant/ui";
import { CollectionOverviewChart } from "@/components/reports/charts";
import { Skeleton } from "@/components/ui/skeleton";
import { BriefPanel } from "@/components/warden/brief/BriefPanel";
import { formatInr } from "@/lib/finance";

export interface CollectionTotals {
  today: number;
  week: number;
  month: number;
}

export interface CollectionOverviewPanelProps {
  /** Captured payments (paise), excluding simulated ones; undefined while loading / on error. */
  totals: CollectionTotals | undefined;
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  /** "See all" → Payments, only when the accountant may open it. */
  canOpenPayments: boolean;
}

/**
 * Collection overview: the exact Today / This week / This month figures (easy
 * to read on a phone, where the chart has no hover) above the same bar chart
 * the dashboard has always shown. The figures are label-left / amount-right
 * rows wherever three columns would be too narrow for an exact lakh-scale
 * amount (phones, and the 2/3 column beside the sidebar at lg), and three
 * columns from sm and from xl; an amount never wraps mid-number.
 */
const FIGURE_GRID =
  "grid gap-2 sm:grid-cols-3 sm:gap-3 lg:grid-cols-1 lg:gap-2 xl:grid-cols-3 xl:gap-3";
export function CollectionOverviewPanel({
  totals,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  canOpenPayments,
}: CollectionOverviewPanelProps) {
  const figures = totals
    ? [
        { period: "Today", amount_paise: totals.today },
        { period: "This Week", amount_paise: totals.week },
        { period: "This Month", amount_paise: totals.month },
      ]
    : [];

  return (
    <BriefPanel
      icon={TrendingUp}
      tone="success"
      title="Collection overview"
      seeAll={canOpenPayments ? { to: "/accountant/payments" } : undefined}
      seeAllLabel="payments"
    >
      {isLoading ? (
        <div className="space-y-4" aria-busy="true">
          <span className="sr-only">Loading collections</span>
          <div className={FIGURE_GRID}>
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-10 rounded-xl sm:h-16 lg:h-10 xl:h-16" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : isError || !totals ? (
        <AccountantErrorState
          title="Couldn't load collections"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : (
        <div className="space-y-4">
          <dl className={FIGURE_GRID}>
            {figures.map((f) => (
              <div
                key={f.period}
                className="flex min-w-0 items-baseline justify-between gap-3 rounded-xl border border-border/70 bg-muted/30 px-3 py-2 sm:block lg:flex xl:block"
              >
                <dt className="truncate text-xs text-muted-foreground">{f.period}</dt>
                <dd className="whitespace-nowrap text-sm font-semibold tabular-nums text-foreground sm:mt-0.5 sm:text-base lg:mt-0 lg:text-sm xl:mt-0.5 xl:text-base">
                  {formatInr(f.amount_paise)}
                </dd>
              </div>
            ))}
          </dl>
          <CollectionOverviewChart data={figures} />
          <p className="text-xs text-muted-foreground">
            Successful payments received; the week starts on Monday.
          </p>
        </div>
      )}
    </BriefPanel>
  );
}
