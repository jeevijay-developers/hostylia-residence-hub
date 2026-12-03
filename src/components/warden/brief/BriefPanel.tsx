import { useId, type ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowRight, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface BriefPanelProps {
  icon: LucideIcon;
  tone?: StudentTone;
  title: string;
  /** Count badge next to the title; omit while unknown (loading / error). */
  count?: number | null;
  /** "See all" target (search params allowed). */
  seeAll?: LinkProps;
  /** Accessible name suffix for "See all", e.g. "pending complaints". */
  seeAllLabel?: string;
  /** Heading level — h3 under a section's h2 (default), h2 when standalone. */
  as?: "h2" | "h3";
  className?: string;
  children: ReactNode;
}

/**
 * Soft card section used by the Daily Brief: tinted icon, h3 title with an
 * optional count badge, a 40px "See all" link, then the body. The section is
 * labelled by its heading.
 */
export function BriefPanel({
  icon,
  tone = "primary",
  title,
  count,
  seeAll,
  seeAllLabel,
  as: Heading = "h3",
  className,
  children,
}: BriefPanelProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cn(softCardClasses, "p-4 sm:p-5", className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <IconTile icon={icon} tone={tone} size="sm" />
          <Heading
            id={headingId}
            className="flex min-w-0 items-center gap-2 font-display text-base font-bold tracking-tight text-foreground"
          >
            <span className="truncate">{title}</span>
            {count != null ? (
              <span className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground">
                {count.toLocaleString("en-IN")}
              </span>
            ) : null}
          </Heading>
        </div>
        {seeAll ? (
          <Link
            {...seeAll}
            className="-my-1.5 -mr-2 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            See all
            {seeAllLabel ? <span className="sr-only"> {seeAllLabel}</span> : null}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Row skeletons for a BriefPanel body. */
export function BriefRowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true">
      <span className="sr-only">Loading</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** "All clear" body for an empty BriefPanel. */
export function BriefAllClear({ icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-border/80 p-3">
      <IconTile icon={icon} tone="success" size="sm" shape="circle" />
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  );
}
