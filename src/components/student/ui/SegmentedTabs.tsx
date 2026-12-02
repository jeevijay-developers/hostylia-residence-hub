import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";

import { cn } from "@/lib/utils";

export interface SegmentedTabItem<T extends string> {
  value: T;
  label: string;
  /** Shown as "Label (n)". Omit (or pass null) while counts are loading/unknown. */
  count?: number | null;
  disabled?: boolean;
}

export interface SegmentedTabsProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  items: ReadonlyArray<SegmentedTabItem<T>>;
  /** Accessible name for the filter group, e.g. "Filter invoices by status". */
  label: string;
  /**
   * Where counts become visible. "sm" keeps them screen-reader-only on phones so
   * four tabs fit one row at 320-360px; "always" (default) shows them everywhere.
   */
  countsFrom?: "always" | "sm";
  /**
   * "card" (default) = standalone pill bar with its own border/surface;
   * "plain" = bare row for use inside an existing card (e.g. the Fees invoice card).
   */
  variant?: "card" | "plain";
  className?: string;
}

/**
 * Pill filter bar (All / Paid / Pending / Overdue). Single-select with radio
 * semantics and roving arrow-key focus (Radix ToggleGroup); it never deselects.
 * Items are at least 40px tall; mobile sizing is tight enough that four short
 * labels fit one row on a 360px phone (pair with `countsFrom="sm"` when counts
 * are shown). If labels still don't fit, the bar scrolls horizontally rather
 * than wrapping or truncating.
 */
export function SegmentedTabs<T extends string>({
  value,
  onValueChange,
  items,
  label,
  countsFrom = "always",
  variant = "card",
  className,
}: SegmentedTabsProps<T>) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        // Radix emits "" when the active item is pressed again — keep the selection.
        const match = items.find((item) => item.value === next);
        if (match) onValueChange(match.value);
      }}
      aria-label={label}
      className={cn(
        "flex w-full gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        variant === "card" && "rounded-2xl border border-border/70 bg-card p-1 shadow-card-ambient",
        className,
      )}
    >
      {items.map((item) => (
        <ToggleGroupPrimitive.Item
          key={item.value}
          value={item.value}
          disabled={item.disabled}
          className={cn(
            "inline-flex min-h-10 min-w-fit flex-1 shrink-0 items-center justify-center whitespace-nowrap rounded-xl px-1.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors min-[400px]:px-2.5 min-[400px]:text-sm sm:px-3",
            // Inset ring: the scroll container would clip an outset one.
            "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            "disabled:pointer-events-none disabled:opacity-50",
            "data-[state=on]:bg-primary/10 data-[state=on]:font-semibold data-[state=on]:text-primary",
          )}
        >
          {/* Inline wrapper (flex would strip the separating space) so the accessible
              name stays "Paid (3)" even while the count is visually hidden; a
              trailing space at the end of the line takes no room on screen. */}
          <span>
            {item.label}
            {item.count != null ? (
              <>
                {" "}
                <span
                  className={cn("tabular-nums", countsFrom === "sm" && "sr-only sm:not-sr-only")}
                >
                  ({item.count.toLocaleString("en-IN")})
                </span>
              </>
            ) : null}
          </span>
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
}
