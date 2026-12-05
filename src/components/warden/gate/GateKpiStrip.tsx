import { ChevronRight, type LucideIcon } from "lucide-react";

import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface GateKpi {
  key: string;
  icon: LucideIcon;
  tone: StudentTone;
  label: string;
  caption: string;
  value: number;
  isLoading: boolean;
  /** Opens the tab / filter this number comes from. */
  onSelect: () => void;
}

// Static class names (Tailwind can't see dynamically built ones). lg+ reference KPI grid:
// up to three per row next to the sidebar, all of them in one row from 2xl.
const DESK_COLS: Record<number, string> = {
  1: "lg:grid-cols-1",
  2: "lg:grid-cols-2",
  3: "lg:grid-cols-3",
  4: "lg:grid-cols-2 xl:grid-cols-4",
  5: "lg:grid-cols-3 2xl:grid-cols-5",
};

/**
 * Today-at-the-gate numbers. Each tile is a button that jumps to the matching
 * list. Phones: one swipeable row (edge to edge, the next tile peeks in) so the
 * tabs stay near the top; tablets: three per row; lg+: reference FinanceKpiTiles.
 *
 * Phone row: the scroller bleeds to the screen edge (-mx-4) but keeps the page's
 * 16px inset as padding AND as scroll-padding, so mandatory snapping rests the
 * first tile on the page gutter instead of flush against the screen edge. The
 * vertical padding sits inside the scroller (overflow-x clips the y axis too),
 * giving a clear gap under the floating header and room for the card shadow.
 */
export function GateKpiStrip({ items }: { items: GateKpi[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <GateKpiPhoneStrip items={items} />
      {/* lg+: reference KPI tiles (FinanceKpiTile), same numbers and click targets. */}
      <ul
        aria-label="Today at the gate"
        className={cn(
          "hidden gap-4 lg:grid",
          DESK_COLS[Math.min(items.length, 5)] ?? "lg:grid-cols-3 2xl:grid-cols-5",
        )}
      >
        {items.map((item) => (
          <li key={item.key} className="min-w-0">
            <FinanceKpiTile
              icon={item.icon}
              label={item.label}
              value={item.value.toLocaleString("en-IN")}
              caption={item.caption}
              isLoading={item.isLoading}
              onClick={item.onSelect}
              actionLabel={`${item.label}: ${item.value.toLocaleString("en-IN")}. ${item.caption}. Show list`}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Phones and tablets (below lg): the swipeable soft-tile strip, unchanged. */
function GateKpiPhoneStrip({ items }: { items: GateKpi[] }) {
  return (
    <ul
      aria-label="Today at the gate"
      className={cn(
        "-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:scroll-px-0 sm:px-0 sm:pb-0 sm:pt-0",
        "lg:hidden",
      )}
    >
      {items.map((item) => (
        <li
          key={item.key}
          className="w-[44%] min-w-[9.5rem] shrink-0 snap-start sm:w-auto sm:min-w-0"
        >
          <button
            type="button"
            onClick={item.onSelect}
            aria-label={
              item.isLoading
                ? `${item.label}: loading`
                : `${item.label}: ${item.value.toLocaleString("en-IN")}. ${item.caption}. Show list`
            }
            className={cn(
              softCardClasses,
              "group relative flex h-full min-h-24 w-full flex-col justify-between gap-3 p-3.5 text-left transition-colors hover:border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:p-4",
            )}
          >
            <span className="flex items-start justify-between gap-2">
              <IconTile icon={item.icon} tone={item.tone} size="sm" />
              <ChevronRight
                className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
            <span className="block min-w-0" aria-hidden="true">
              {item.isLoading ? (
                <Skeleton className="h-7 w-12" />
              ) : (
                <span className="block font-display text-2xl font-bold tabular-nums tracking-tight text-foreground">
                  {item.value.toLocaleString("en-IN")}
                </span>
              )}
              <span className="mt-0.5 block truncate text-sm font-medium text-foreground">
                {item.label}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{item.caption}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
