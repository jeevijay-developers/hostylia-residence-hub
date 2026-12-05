import type { LucideIcon } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/*
 * Desktop (lg+) building blocks for the Gate tabs, matching the Complaints /
 * Allocations reference anatomy: shadcn Card + ModuleCardTitle header, a chip
 * filter group, a Table with SortableHead and a PaginationBar. Phones never
 * render these (every desktop block sits behind `hidden lg:block`).
 */

/** Reference card shell (shadcn Card adds bg-card / border / shadow). */
export const GATE_DESK_CARD = "rounded-2xl border-border/80 shadow-card-ambient";

export interface GateDeskFilterItem<T extends string> {
  value: T;
  label: string;
  /** Shown after the label; null / undefined hides it (loading, or no count). */
  count?: number | null;
}

/** Status filter as the Complaints toolbar's chip group (a radiogroup). */
export function GateDeskFilter<T extends string>({
  value,
  onChange,
  items,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  items: GateDeskFilterItem<T>[];
  label: string;
}) {
  return (
    <div
      className="flex shrink-0 flex-nowrap gap-1 rounded-xl border border-border/80 bg-card p-1"
      role="radiogroup"
      aria-label={label}
    >
      {items.map((item) => {
        const on = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(item.value)}
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {item.label}
            {item.count != null ? (
              <span className="tabular-nums opacity-70">{item.count.toLocaleString("en-IN")}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Table-row placeholders inside a desktop card. */
export function GateDeskSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-12 w-full rounded-xl" />
      ))}
    </div>
  );
}

/** Empty list inside a desktop card (no nested card chrome). */
export function GateDeskEmpty({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border/80 px-6 py-10 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {description ? (
          <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
