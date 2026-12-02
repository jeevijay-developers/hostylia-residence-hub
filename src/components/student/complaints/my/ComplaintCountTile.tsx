import type { LucideIcon } from "lucide-react";

import { toneSurfaceClasses, toneTextClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface ComplaintCountTileProps {
  label: string;
  icon: LucideIcon;
  tone: StudentTone;
  value: number | null;
  isLoading?: boolean;
  /** Short screen-reader explanation of what is counted (e.g. "open or in progress"). */
  description?: string;
  className?: string;
}

/**
 * Compact tinted count tile (My Complaints summary row): large figure with the
 * tone icon at the top right and the label below. Colour is never the only
 * signal — every tile carries its own icon and text label. Shows "—" when the
 * count is unavailable (never a misleading 0).
 */
export function ComplaintCountTile({
  label,
  icon: Icon,
  tone,
  value,
  isLoading = false,
  description,
  className,
}: ComplaintCountTileProps) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col justify-between gap-1 rounded-2xl border p-2.5 shadow-card-ambient sm:p-4",
        toneSurfaceClasses[tone],
        tone === "muted" && "bg-muted/40",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-1 sm:gap-2">
        {isLoading ? (
          <Skeleton className="h-8 w-10" />
        ) : (
          <span
            className={cn(
              "font-display text-2xl font-bold leading-none tracking-tight tabular-nums sm:text-3xl",
              toneTextClasses[tone],
            )}
          >
            {value == null ? (
              <>
                <span aria-hidden="true">—</span>
                <span className="sr-only">Unavailable</span>
              </>
            ) : (
              value.toLocaleString("en-IN")
            )}
          </span>
        )}
        <Icon
          className={cn("h-5 w-5 shrink-0 sm:h-6 sm:w-6", toneTextClasses[tone])}
          aria-hidden="true"
        />
      </div>
      <p className="truncate text-xs font-medium text-foreground min-[400px]:text-sm">
        {label}
        {description ? <span className="sr-only"> ({description})</span> : null}
      </p>
    </li>
  );
}
