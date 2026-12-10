import { Link, type LinkProps } from "@tanstack/react-router";
import { RotateCw, type LucideIcon } from "lucide-react";

import {
  IconTile,
  softCardClasses,
  toneBlobClasses,
  toneSoftClasses,
  type StudentTone,
} from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface AccountantKpiTileProps {
  icon: LucideIcon;
  tone: StudentTone;
  label: string;
  /**
   * Pre-formatted, short display value (e.g. formatInrCompact(paise) or a count) —
   * money stays paise until here. Never wraps, so it must fit a 2-up phone tile.
   */
  value: string;
  /**
   * Exact figure (e.g. formatInr(paise)) when `value` is abbreviated: shown as the
   * value's tooltip and read by screen readers instead of the abbreviation.
   */
  exactValue?: string;
  /** Short caption; may wrap to a second line on narrow tiles (never truncated). */
  caption: string;
  /** Icon for the caption chip — the caption always pairs text with an icon. */
  captionIcon: LucideIcon;
  /** Opens the tile's list (search params allowed). Omit for a non-interactive tile. */
  link?: LinkProps;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

/**
 * Dashboard KPI card — the Warden Daily Brief / student Home stat-tile look
 * (soft card, corner blob, tinted icon tile, big value, caption chip), but the
 * value is a pre-formatted string so money (₹) fits — pass a compact amount plus
 * `exactValue` so it never splits mid-number on a 360px phone. Loading shows skeletons;
 * an error shows "—" with a retry button, never a misleading ₹0.
 */
export function AccountantKpiTile({
  icon,
  tone,
  label,
  value,
  exactValue,
  caption,
  captionIcon: CaptionIcon,
  link,
  isLoading = false,
  isError = false,
  onRetry,
}: AccountantKpiTileProps) {
  const isLinked = !!link && !isLoading && !isError;

  const heading = (
    <>
      <span className="line-clamp-2 min-h-10 text-sm leading-5 text-muted-foreground sm:line-clamp-1 sm:min-h-0">
        {label}
      </span>
      <span className="mt-0.5 block truncate whitespace-nowrap font-display text-xl font-bold tracking-tight text-foreground tabular-nums sm:text-2xl">
        {isLoading ? (
          <Skeleton className="my-1 h-7 w-20" />
        ) : isError ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">unavailable</span>
          </>
        ) : exactValue && exactValue !== value ? (
          <>
            <span aria-hidden="true" title={exactValue}>
              {value}
            </span>
            <span className="sr-only">{exactValue}</span>
          </>
        ) : (
          value
        )}
      </span>
    </>
  );

  return (
    <div
      className={cn(
        softCardClasses,
        "relative flex h-full flex-col overflow-hidden p-4 transition-[box-shadow,border-color]",
        // The hover shadow is invisible on the dark navy ground, so dark mode also
        // lifts the border (light mode is unchanged: shadow only).
        isLinked &&
          "hover:shadow-md dark:hover:border-primary/40 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
      )}
      aria-busy={isLoading || undefined}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -right-8 -top-8 h-20 w-20 rounded-full",
          toneBlobClasses[tone],
        )}
      />
      <IconTile icon={icon} tone={tone} className="relative" />
      <div className="mt-3 min-w-0">
        {isLinked && link ? (
          <Link
            {...link}
            className="block focus-visible:outline-none after:absolute after:inset-0 after:content-['']"
          >
            {heading}
          </Link>
        ) : (
          heading
        )}
      </div>
      <div className="mt-auto min-w-0 pt-2">
        {isLoading ? (
          <Skeleton className="h-5 w-20 rounded-full" />
        ) : isError ? (
          onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="relative z-10 inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive transition-colors after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
              <span className="sr-only"> loading {label}</span>
            </button>
          ) : null
        ) : (
          // Not TonePill: its text is single-line + truncated, which hides the caption
          // (and any figure in it) on a ~124px phone tile. This chip wraps instead.
          <span
            className={cn(
              "inline-flex max-w-full items-start gap-1 rounded-lg px-2 py-0.5 text-xs font-medium leading-4",
              toneSoftClasses[tone],
            )}
          >
            <CaptionIcon className="h-3.5 w-3.5 shrink-0 translate-y-px" aria-hidden="true" />
            <span className="min-w-0 break-words">{caption}</span>
          </span>
        )}
      </div>
    </div>
  );
}
