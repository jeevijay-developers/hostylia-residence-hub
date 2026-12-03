import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { RotateCw } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * KPI tile for money figures — same look as the Overview tab's KpiTile, but
 * the value is pre-formatted (₹8.76L) with the exact amount in its tooltip.
 */
export function FinanceKpiTile({
  icon: Icon,
  label,
  value,
  valueTitle,
  badge,
  caption,
  isLoading,
  isError,
  onRetry,
  onClick,
  actionLabel,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  valueTitle?: string;
  badge?: ReactNode;
  caption: string;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  /** Makes the tile a link-like button (e.g. "open the overdue invoices"). */
  onClick?: () => void;
  /** Accessible name for the clickable tile. */
  actionLabel?: string;
}) {
  // `@container`: a tile narrower than 11rem (two-up KPI grids on phones) stacks its icon above
  // the figures with a smaller icon and lets the label / caption wrap (phones have no hover, so a
  // `title` tooltip can't reveal truncated text); wider tiles (every sm+ layout) keep the original
  // single-line row.
  const body = (
    <div
      className={cn(
        "@container h-full rounded-2xl border border-border/80 bg-card p-4 shadow-card-ambient",
        onClick && "transition-colors hover:border-primary/30 hover:bg-primary/5",
      )}
    >
      <div className="flex h-full flex-col items-start gap-2.5 @[11rem]:flex-row @[11rem]:items-center @[11rem]:gap-3.5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary @[11rem]:h-12 @[11rem]:w-12">
          <Icon className="h-5 w-5 @[11rem]:h-6 @[11rem]:w-6" aria-hidden="true" />
        </span>
        <div className="w-full min-w-0 flex-1">
          <p className="break-words text-sm leading-snug text-muted-foreground @[11rem]:truncate @[11rem]:leading-normal">
            {label}
          </p>
          {isLoading ? (
            <Skeleton className="mt-1 h-8 w-24" />
          ) : isError ? (
            <div className="mt-1 flex items-center gap-2">
              <p className="font-display text-2xl font-semibold text-muted-foreground">—</p>
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCw className="h-3 w-3" aria-hidden="true" /> Try again
                </button>
              ) : null}
            </div>
          ) : (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <p
                className="font-display text-2xl font-semibold tracking-tight text-foreground tabular-nums sm:text-[28px]"
                title={valueTitle}
              >
                {value}
              </p>
              {badge}
            </div>
          )}
          <p
            className="mt-0.5 break-words text-xs text-muted-foreground @[11rem]:truncate"
            title={isError ? undefined : caption}
          >
            {isError ? "Couldn’t load this figure." : caption}
          </p>
        </div>
      </div>
    </div>
  );
  if (!onClick || isError || isLoading) return body;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={actionLabel}
      className="block w-full rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </button>
  );
}

/** Small count pill next to a KPI value ("4 residents"), icon + text. */
export function CountPill({
  icon: Icon,
  children,
  tone = "muted",
}: {
  icon: LucideIcon;
  children: ReactNode;
  tone?: "muted" | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        tone === "warning" ? "bg-warning/10 text-warning" : "bg-muted text-foreground",
      )}
    >
      <Icon className="h-3 w-3" aria-hidden="true" />
      {children}
    </span>
  );
}
