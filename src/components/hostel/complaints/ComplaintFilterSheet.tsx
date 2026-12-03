import type { ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";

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
 * Phone "Filter" button + bottom sheet for the complaints list (ComplaintsWorkspace
 * `mobileFirst` only). One 40px button with an active-count badge sits beside the
 * search; the sheet holds every sort and filter group (the same state the md+
 * selects drive, so choices apply immediately), "Clear all" and a close button that
 * shows how many complaints match. Pass `className="md:hidden"`.
 */
export function ComplaintFilterSheet({
  activeCount,
  onClearAll,
  resultCount,
  className,
  children,
}: {
  /** Non-default filter / sort choices, shown as a badge on the button. */
  activeCount: number;
  /** Back to every complaint in the default order (the search is left alone). */
  onClearAll: () => void;
  /** Complaints matching the current filters, when known. */
  resultCount?: number;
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
            activeCount > 0 ? `Filter and sort, ${activeCount} active` : "Filter and sort"
          }
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
          <span>Filter</span>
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
          <SheetTitle>Filter &amp; sort complaints</SheetTitle>
          <SheetDescription>Choices apply to the list straight away.</SheetDescription>
        </SheetHeader>
        <div className="mt-5 space-y-5">{children}</div>
        <SheetFooter className="mt-6 flex-row gap-2 sm:justify-between sm:space-x-0">
          <Button
            type="button"
            variant="outline"
            className="h-11 flex-1 gap-2 rounded-xl"
            disabled={activeCount === 0}
            onClick={onClearAll}
          >
            <X className="h-4 w-4" aria-hidden="true" />
            Clear all
          </Button>
          <SheetClose asChild>
            <Button type="button" className="h-11 flex-1 rounded-xl">
              {resultCount === undefined
                ? "Show results"
                : `Show ${resultCount.toLocaleString("en-IN")} ${
                    resultCount === 1 ? "complaint" : "complaints"
                  }`}
            </Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
