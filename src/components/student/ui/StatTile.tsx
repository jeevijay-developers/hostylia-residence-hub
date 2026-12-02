import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { CircleAlert, RotateCw, type LucideIcon } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { IconTile } from "./IconTile";
import { TonePill } from "./TonePill";
import { softCardClasses, toneBlobClasses, type StudentTone } from "./tones";

export interface StatTileProps {
  icon: LucideIcon;
  tone?: StudentTone;
  label: string;
  /** Big value. Ignored while loading; replaced by "—" on error. */
  value?: ReactNode;
  /** Caption pill text under the value (e.g. "Your allocation", "Outstanding"). */
  caption?: ReactNode;
  /** Caption pill tone — defaults to the tile tone. */
  captionTone?: StudentTone;
  /** Caption pill icon — pass one whenever the caption conveys a status. */
  captionIcon?: LucideIcon;
  /** Makes the whole tile a link (stretched link; `action` stays independently clickable). */
  to?: LinkProps["to"];
  isLoading?: boolean;
  isError?: boolean;
  /** Shown as a "Retry" button in the error state. */
  onRetry?: () => void;
  /** Extra interactive content below the caption (e.g. a "Pay now" button). */
  action?: ReactNode;
  className?: string;
}

/**
 * Home dashboard 2x2 stat card: soft card with a decorative corner blob in the
 * tone, tinted icon tile, label, large value and a caption pill. Loading shows
 * skeletons; error shows "—" plus a retry control (never a misleading 0).
 */
export function StatTile({
  icon,
  tone = "primary",
  label,
  value,
  caption,
  captionTone,
  captionIcon,
  to,
  isLoading = false,
  isError = false,
  onRetry,
  action,
  className,
}: StatTileProps) {
  const isLinked = to !== undefined && !isLoading && !isError;

  const heading = (
    <>
      <span className="block text-sm text-muted-foreground">{label}</span>
      <span className="mt-0.5 block truncate font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
        {isLoading ? (
          <Skeleton className="my-1 h-6 w-24" />
        ) : isError ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">{label} unavailable</span>
          </>
        ) : (
          (value ?? "—")
        )}
      </span>
    </>
  );

  let footer: ReactNode = null;
  if (isLoading) {
    footer = <Skeleton className="h-5 w-20 rounded-full" />;
  } else if (isError) {
    footer = onRetry ? (
      <button
        type="button"
        onClick={onRetry}
        // The transparent after: layer extends the hit area to 40px tall without
        // changing the compact pill look.
        className="relative z-10 inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive transition-colors after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
        Couldn&apos;t load · Retry
        <span className="sr-only"> {label}</span>
      </button>
    ) : (
      <TonePill tone="danger" icon={CircleAlert}>
        Couldn&apos;t load
      </TonePill>
    );
  } else if (caption != null && caption !== "") {
    footer = (
      <TonePill tone={captionTone ?? tone} icon={captionIcon}>
        {caption}
      </TonePill>
    );
  }

  return (
    <div
      className={cn(
        softCardClasses,
        "relative flex h-full flex-col overflow-hidden p-4 transition-shadow",
        isLinked && "hover:shadow-md has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring",
        className,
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
            to={to}
            className="block focus-visible:outline-none after:absolute after:inset-0 after:content-['']"
          >
            {heading}
          </Link>
        ) : (
          heading
        )}
      </div>
      {footer ? <div className="mt-2 min-w-0">{footer}</div> : null}
      {action ? <div className="relative z-10 mt-3">{action}</div> : null}
    </div>
  );
}
