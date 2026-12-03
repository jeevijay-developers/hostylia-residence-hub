import type { ReactNode } from "react";
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import { Check, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Phone filter / sort sheet for the finance lists (opt-in via each list's
 * `filtersInSheet` prop — Admin and Warden never pass it, so their layouts are
 * unchanged). A "Filters" button (40px, with an active-count badge) opens a
 * bottom sheet holding the list's filter and sort groups; choices apply
 * immediately (the same state the desktop selects drive) and "Show results"
 * just closes the sheet. Pass `className="md:hidden"` so the button only
 * shows where the inline selects are hidden.
 */
export function FinanceFilterSheet({
  title,
  description,
  activeCount,
  onReset,
  resultsLabel = "Show results",
  className,
  children,
}: {
  /** Sheet title, e.g. "Filter invoices". */
  title: string;
  description?: string;
  /** Non-default filter / sort choices, shown as a badge on the trigger. */
  activeCount: number;
  /** Back to the defaults (all statuses, default sort). */
  onReset: () => void;
  resultsLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={cn("h-10 shrink-0 gap-2 rounded-xl px-3", className)}
          aria-label={
            activeCount > 0 ? `Filters and sort, ${activeCount} active` : "Filters and sort"
          }
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span>Filters</span>
          {activeCount > 0 ? (
            <span
              aria-hidden="true"
              className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-semibold tabular-nums text-primary-foreground"
            >
              {activeCount}
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <SheetHeader className="pr-8 text-left">
          <SheetTitle>{title}</SheetTitle>
          {description ? <SheetDescription>{description}</SheetDescription> : null}
        </SheetHeader>
        <div className="mt-5 space-y-5">{children}</div>
        <SheetFooter className="mt-6 flex-row gap-2 sm:justify-between sm:space-x-0">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 rounded-xl"
            disabled={activeCount === 0}
            onClick={onReset}
          >
            Reset
          </Button>
          <SheetClose asChild>
            <Button type="button" className="h-11 flex-1 rounded-xl">
              {resultsLabel}
            </Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export interface FilterChoice<T extends string> {
  value: T;
  label: string;
  /** Optional count shown after the label, e.g. "Deposits (3)". */
  count?: number;
}

/**
 * One single-select group inside the filter sheet (status, method, sort…):
 * wrapping 40px chips with radio semantics and arrow-key focus (Radix
 * ToggleGroup). The selected chip shows a check icon as well as its colour,
 * and pressing it again never clears the choice.
 */
export function FilterChoiceGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  hint,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<FilterChoice<T>>;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Shown under the label, e.g. why the group is disabled. */
  hint?: string;
}) {
  return (
    <div className="space-y-2">
      <div>
        <p className="text-sm font-semibold text-foreground">{label}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <ToggleGroupPrimitive.Root
        type="single"
        value={value}
        disabled={disabled}
        aria-label={label}
        onValueChange={(next) => {
          const match = options.find((o) => o.value === next);
          if (match) onChange(match.value);
        }}
        className="flex flex-wrap gap-2"
      >
        {options.map((o) => (
          <ToggleGroupPrimitive.Item
            key={o.value}
            value={o.value}
            className={cn(
              "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border/80 bg-card px-3.5 text-sm font-medium text-muted-foreground transition-colors",
              "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "disabled:pointer-events-none disabled:opacity-50",
              "data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10 data-[state=on]:font-semibold data-[state=on]:text-primary",
              "[&[data-state=off]>svg]:hidden",
            )}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {o.label}
              {o.count != null ? (
                <span className="tabular-nums"> ({o.count.toLocaleString("en-IN")})</span>
              ) : null}
            </span>
          </ToggleGroupPrimitive.Item>
        ))}
      </ToggleGroupPrimitive.Root>
    </div>
  );
}
