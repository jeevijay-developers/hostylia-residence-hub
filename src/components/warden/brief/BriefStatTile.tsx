import { Link, type LinkProps } from "@tanstack/react-router";
import { RotateCw, type LucideIcon } from "lucide-react";

import {
  IconTile,
  TonePill,
  softCardClasses,
  toneBlobClasses,
  type StudentTone,
} from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface BriefStatTileProps {
  icon: LucideIcon;
  tone: StudentTone;
  label: string;
  value: number;
  caption: string;
  /** Icon for the caption pill — the caption always pairs text with an icon. */
  captionIcon: LucideIcon;
  /** Full link target, search params included (the kit StatTile takes `to` only). */
  link: LinkProps;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

/**
 * Daily Brief KPI card — the student Home StatTile look (soft card, corner
 * blob, tinted icon tile, big value, caption pill) with a link that can carry
 * search params, so e.g. "Absent" opens attendance pre-filtered. Loading shows
 * skeletons; an error shows "—" and a retry button, never a misleading 0.
 */
export function BriefStatTile({
  icon,
  tone,
  label,
  value,
  caption,
  captionIcon,
  link,
  isLoading = false,
  isError = false,
  onRetry,
}: BriefStatTileProps) {
  const isLinked = !isLoading && !isError;
  const formatted = value.toLocaleString("en-IN");

  const heading = (
    <>
      <span className="line-clamp-2 min-h-10 text-sm leading-5 text-muted-foreground sm:line-clamp-1 sm:min-h-0">
        {label}
      </span>
      <span className="mt-0.5 block font-display text-2xl font-bold tracking-tight text-foreground tabular-nums">
        {isLoading ? (
          <Skeleton className="my-1 h-7 w-14" />
        ) : isError ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">unavailable</span>
          </>
        ) : (
          formatted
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
        {isLinked ? (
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
      <div className="mt-2 min-w-0">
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
          <TonePill tone={tone} icon={captionIcon}>
            {caption}
          </TonePill>
        )}
      </div>
    </div>
  );
}
