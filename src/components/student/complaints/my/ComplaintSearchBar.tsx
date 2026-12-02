import type { Ref } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

import { softCardClasses } from "@/components/student/ui";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ComplaintSearchBarProps {
  query: string;
  onQueryChange: (next: string) => void;
  /** Number of non-default filter-sheet settings (shown as a badge on the button). */
  activeFilterCount: number;
  onOpenFilters: () => void;
  isFiltersOpen: boolean;
  /** Ref to the filter button, so the filter sheet can return focus to it on close. */
  filterButtonRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
}

/** Search field + filter button row (My Complaints). Search is client-side over the student's own list. */
export function ComplaintSearchBar({
  query,
  onQueryChange,
  activeFilterCount,
  onOpenFilters,
  isFiltersOpen,
  filterButtonRef,
  disabled = false,
}: ComplaintSearchBarProps) {
  const filterLabel =
    activeFilterCount > 0 ? `Filter and sort, ${activeFilterCount} active` : "Filter and sort";

  return (
    <div className="flex items-center gap-2 sm:gap-3" role="search" aria-label="Search complaints">
      <div className="relative min-w-0 flex-1">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search by title, category or ID…"
          aria-label="Search by title, category or complaint ID"
          enterKeyHint="search"
          autoComplete="off"
          maxLength={80}
          disabled={disabled}
          className={cn(
            "h-12 rounded-2xl bg-card pl-11 shadow-card-ambient",
            "[&::-webkit-search-cancel-button]:appearance-none",
            query ? "pr-11" : "pr-3.5",
          )}
        />
        {query ? (
          <button
            type="button"
            onClick={() => onQueryChange("")}
            aria-label="Clear search"
            className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <button
        ref={filterButtonRef}
        type="button"
        onClick={onOpenFilters}
        aria-label={filterLabel}
        aria-haspopup="dialog"
        aria-expanded={isFiltersOpen}
        disabled={disabled}
        className={cn(
          softCardClasses,
          "relative grid h-12 w-12 shrink-0 place-items-center text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
          activeFilterCount > 0 && "border-primary/40 bg-primary/10",
        )}
      >
        <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
        {activeFilterCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground tabular-nums"
          >
            {activeFilterCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
