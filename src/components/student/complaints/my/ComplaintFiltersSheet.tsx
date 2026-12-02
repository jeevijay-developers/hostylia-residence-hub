import { useId, useRef, type RefObject } from "react";
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import { ArrowDownUp, LayoutGrid, RotateCcw, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { categoryVisual } from "../complaint-category";
import { complaintPriorityMeta } from "../complaint-priority";
import {
  ANY_CATEGORY,
  DEFAULT_SHEET_FILTERS,
  PRIORITY_FILTER_ORDER,
  SORT_OPTIONS,
  isComplaintPriority,
  type CategoryOption,
  type MyComplaintSheetFilters,
} from "./my-complaints-filters";

export interface ComplaintFiltersSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: MyComplaintSheetFilters;
  onValueChange: (next: MyComplaintSheetFilters) => void;
  categories: ReadonlyArray<CategoryOption>;
  /** Complaints matching search + tab + these filters, for the "Show N" button. */
  resultCount: number;
  /**
   * Element to focus when the sheet closes. The sheet is opened by a plain
   * button (not a SheetTrigger), so Radix has no trigger to restore focus to.
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
}

interface ChipOption {
  value: string;
  label: string;
  icon?: LucideIcon;
}

/**
 * Priority / category filters and sort order for My Complaints. Changes apply
 * immediately (the list behind updates live); "Show N complaints" just closes.
 * Bottom sheet on phones, side sheet from md.
 */
export function ComplaintFiltersSheet({
  open,
  onOpenChange,
  value,
  onValueChange,
  categories,
  resultCount,
  returnFocusRef,
}: ComplaintFiltersSheetProps) {
  const isMobile = useIsMobile();
  const showButtonRef = useRef<HTMLButtonElement>(null);

  const priorityOptions: ChipOption[] = [
    { value: "any", label: "Any" },
    ...PRIORITY_FILTER_ORDER.map((p) => {
      const meta = complaintPriorityMeta(p);
      return { value: p, label: meta.label, icon: meta.icon };
    }),
  ];

  const categoryChoices: ChipOption[] = [
    { value: ANY_CATEGORY, label: "All categories", icon: LayoutGrid },
    ...categories.map((c) => ({
      value: c.key,
      label: c.name,
      icon: categoryVisual(c.name).icon,
    })),
  ];

  const sortOptions: ChipOption[] = SORT_OPTIONS.map((s) => ({ value: s.value, label: s.label }));

  const isDefault =
    value.priority === DEFAULT_SHEET_FILTERS.priority &&
    value.category === DEFAULT_SHEET_FILTERS.category &&
    value.sort === DEFAULT_SHEET_FILTERS.sort;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current) return;
          event.preventDefault();
          returnFocusRef.current.focus();
        }}
        className={cn(
          "flex flex-col gap-5 overflow-y-auto",
          isMobile ? "max-h-[88dvh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="text-left">
          <SheetTitle>Filter & sort</SheetTitle>
          <SheetDescription>Narrow down your complaints by priority or category.</SheetDescription>
        </SheetHeader>

        <ChipGroup
          title="Sort by"
          titleIcon={ArrowDownUp}
          options={sortOptions}
          value={value.sort}
          onValueChange={(next) => {
            const match = SORT_OPTIONS.find((s) => s.value === next);
            if (match) onValueChange({ ...value, sort: match.value });
          }}
        />

        <ChipGroup
          title="Priority"
          options={priorityOptions}
          value={value.priority}
          onValueChange={(next) => {
            if (next === "any" || isComplaintPriority(next)) {
              onValueChange({ ...value, priority: next });
            }
          }}
        />

        <ChipGroup
          title="Category"
          options={categoryChoices}
          value={value.category}
          onValueChange={(next) => onValueChange({ ...value, category: next })}
          emptyHint={
            categories.length === 0 ? "Categories appear here once you raise a complaint." : null
          }
        />

        <SheetFooter className="mt-auto gap-2 pt-2 sm:space-x-0">
          <Button
            type="button"
            variant="outline"
            className="min-h-10 rounded-xl"
            disabled={isDefault}
            onClick={() => {
              onValueChange(DEFAULT_SHEET_FILTERS);
              // Reset disables itself; move focus on before it does so it never drops to <body>.
              showButtonRef.current?.focus();
            }}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Reset
          </Button>
          <Button
            ref={showButtonRef}
            type="button"
            className="min-h-10 rounded-xl"
            onClick={() => onOpenChange(false)}
          >
            {resultCount === 1 ? "Show 1 complaint" : `Show ${resultCount} complaints`}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function ChipGroup({
  title,
  titleIcon: TitleIcon,
  options,
  value,
  onValueChange,
  emptyHint,
}: {
  title: string;
  titleIcon?: LucideIcon;
  options: ReadonlyArray<ChipOption>;
  value: string;
  onValueChange: (next: string) => void;
  emptyHint?: string | null;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-2.5">
      <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {TitleIcon ? <TitleIcon className="h-4 w-4 text-primary" aria-hidden="true" /> : null}
        {title}
      </h3>
      <ToggleGroupPrimitive.Root
        type="single"
        value={value}
        onValueChange={(next) => {
          // Radix emits "" when the active chip is pressed again — keep the selection.
          if (next) onValueChange(next);
        }}
        aria-labelledby={headingId}
        className="flex flex-wrap gap-2"
      >
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <ToggleGroupPrimitive.Item
              key={option.value}
              value={option.value}
              className={cn(
                "inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-sm font-medium text-muted-foreground transition-colors",
                "hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "data-[state=on]:border-primary/40 data-[state=on]:bg-primary/10 data-[state=on]:font-semibold data-[state=on]:text-primary",
              )}
            >
              {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
              <span className="truncate">{option.label}</span>
            </ToggleGroupPrimitive.Item>
          );
        })}
      </ToggleGroupPrimitive.Root>
      {emptyHint ? <p className="text-xs text-muted-foreground">{emptyHint}</p> : null}
    </section>
  );
}
