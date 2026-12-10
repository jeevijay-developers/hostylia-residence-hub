import { Link, type LinkProps } from "@tanstack/react-router";
import { RotateCw, type LucideIcon } from "lucide-react";

import { toneSoftClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface BriefKpiTileProps {
  icon: LucideIcon;
  tone: StudentTone;
  label: string;
  /** A count (formatted en-IN here) or a pre-formatted figure such as formatInrCompact(paise). */
  value: number | string;
  /**
   * Exact figure when `value` is abbreviated (e.g. formatInr(paise) for "₹12.48L"): shown as the
   * value's tooltip and read by screen readers instead of the abbreviation.
   */
  exactValue?: string;
  caption: string;
  /** Full link target, search params included. Omit for a non-interactive tile. */
  link?: LinkProps;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

/**
 * Desktop (lg+) Daily Brief KPI tile — the reference KpiTile / FinanceKpiTile
 * anatomy (bordered card, 48px tinted icon tile, muted label, 28px value,
 * one-line caption) with the same link, loading and error behaviour as the
 * phone BriefStatTile: the label + value are a real link (search params kept,
 * whole tile clickable); loading shows a skeleton; an error shows "—" with a
 * retry button, never a misleading 0.
 */
export function BriefKpiTile({
  icon: Icon,
  tone,
  label,
  value,
  exactValue,
  caption,
  link,
  isLoading = false,
  isError = false,
  onRetry,
}: BriefKpiTileProps) {
  const isLinked = !!link && !isLoading && !isError;
  const display = typeof value === "number" ? value.toLocaleString("en-IN") : value;

  const heading = (
    <>
      <span className="block truncate text-sm text-muted-foreground" title={label}>
        {label}
      </span>
      {isLoading ? (
        <Skeleton className="mt-1 h-8 w-16" />
      ) : isError ? (
        <span className="mt-0.5 block font-display text-2xl font-semibold text-muted-foreground sm:text-[28px]">
          <span aria-hidden="true">—</span>
          <span className="sr-only">unavailable</span>
        </span>
      ) : (
        <span className="mt-0.5 block truncate whitespace-nowrap font-display text-2xl font-semibold tracking-tight text-foreground tabular-nums sm:text-[28px]">
          {exactValue && exactValue !== display ? (
            <>
              <span aria-hidden="true" title={exactValue}>
                {display}
              </span>
              <span className="sr-only">{exactValue}</span>
            </>
          ) : (
            display
          )}
        </span>
      )}
    </>
  );

  return (
    <div
      className={cn(
        "relative flex h-full items-center gap-3.5 rounded-2xl border border-border/80 bg-card p-4 shadow-card-ambient transition-colors",
        isLinked &&
          "hover:border-primary/30 hover:bg-primary/5 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
      )}
      aria-busy={isLoading || undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid h-12 w-12 shrink-0 place-items-center rounded-xl",
          toneSoftClasses[tone],
        )}
      >
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1">
        {isLinked && link ? (
          <Link
            {...link}
            className="block focus-visible:outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
          >
            {heading}
          </Link>
        ) : (
          heading
        )}
        {isError ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <p className="text-xs text-muted-foreground">Couldn’t load this figure.</p>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RotateCw className="h-3 w-3" aria-hidden="true" /> Try again
                <span className="sr-only"> loading {label}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={caption}>
            {caption}
          </p>
        )}
      </div>
    </div>
  );
}
