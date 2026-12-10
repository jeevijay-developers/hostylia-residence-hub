import { useMemo, useRef, useState } from "react";
import { AlertCircle, BellOff, FilterX, Pin, RotateCw, SearchX } from "lucide-react";

import { SegmentedTabs, softCardClasses, type SegmentedTabItem } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useNowTick } from "@/lib/notice-time";
import { useTenantNotices, type NoticeRow } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { NoticeCard } from "./NoticeCard";
import { NoticeSearchField } from "./NoticeSearchField";
import {
  NOTICE_PRIORITY_FILTERS,
  countByPriority,
  groupNotices,
  matchesNoticeSearch,
  noticePriority,
  type NoticePriorityFilter,
} from "./notice-display";

/** Audiences a student sees (unchanged from the previous feed). */
const STUDENT_AUDIENCES: ReadonlyArray<NoticeRow["audience_type"]> = ["ALL", "STUDENTS"];

const SEARCH_DEBOUNCE_MS = 200;

/**
 * Page wrapper shared with the route's loading / message states: the same
 * max-w-6xl frame as the other dashboards (notices flow into two columns from `lg`).
 */
export const NOTICES_PAGE_CLASSES = "mx-auto w-full max-w-6xl space-y-4 sm:space-y-5";

/** Notice cards: one column on phones, two from `lg` (each card keeps its own height). */
const NOTICE_GRID_CLASSES = "grid gap-3 lg:grid-cols-2 lg:items-start lg:gap-4";

export interface StudentNoticesScreenProps {
  tenantId: string;
  propertyId: string;
}

/**
 * Student Notices (/student/notices). Same data rules as before: published,
 * unexpired notices for the student's tenant + property (re-checked every 30s
 * and refreshed by realtime inside useTenantNotices), audience ALL / STUDENTS.
 * Search + priority tabs narrow the list client-side (at most 50 rows loaded);
 * results are grouped by recency, with live urgent notices pinned on "All".
 */
export function StudentNoticesScreen({ tenantId, propertyId }: StudentNoticesScreenProps) {
  const noticesQ = useTenantNotices(tenantId, propertyId);
  const now = useNowTick(60_000);
  const [tab, setTab] = useState<NoticePriorityFilter>("ALL");
  const [query, setQuery] = useState("");
  const debouncedSearch = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  // Typing is debounced, but clearing (button, "Clear filters", emptied field)
  // applies at once so stale "no match" states never linger.
  const debouncedQuery = query.trim() === "" ? "" : debouncedSearch;
  const listHeadingRef = useRef<HTMLHeadingElement>(null);

  // A failed background refetch keeps cached rows (React Query v5): only a
  // first-load failure replaces the list.
  const hasData = noticesQ.data !== undefined;
  const isLoadError = noticesQ.isError && !hasData;
  const isRefreshError = noticesQ.isError && hasData;

  const notices = useMemo(
    () => (noticesQ.data ?? []).filter((n) => STUDENT_AUDIENCES.includes(n.audience_type)),
    [noticesQ.data],
  );
  const searched = useMemo(
    () => notices.filter((n) => matchesNoticeSearch(n, debouncedQuery)),
    [notices, debouncedQuery],
  );
  const counts = useMemo(() => countByPriority(searched), [searched]);
  const visible = useMemo(
    () => (tab === "ALL" ? searched : searched.filter((n) => noticePriority(n.priority) === tab)),
    [searched, tab],
  );
  const groups = useMemo(() => groupNotices(visible, now, tab === "ALL"), [visible, now, tab]);

  const hasSearch = debouncedQuery.trim().length > 0;
  const isFiltered = hasSearch || tab !== "ALL";

  const tabs: ReadonlyArray<SegmentedTabItem<NoticePriorityFilter>> = NOTICE_PRIORITY_FILTERS.map(
    (f) => ({
      value: f.value,
      label: f.label,
      count: hasData ? counts[f.value] : null,
      disabled: !hasData,
    }),
  );

  const clearFilters = () => {
    setQuery("");
    setTab("ALL");
    // The clicked button unmounts; move focus to the stable list heading.
    listHeadingRef.current?.focus();
  };

  const showToolbar = noticesQ.isLoading || (hasData && notices.length > 0);

  return (
    <div className={NOTICES_PAGE_CLASSES}>
      {/* The top bar shows the visible title and back button. */}
      <h1 className="sr-only">Notices</h1>

      {showToolbar ? (
        // Desktop: search and the priority tabs share one row.
        <div className="space-y-3 lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-center lg:gap-4 lg:space-y-0">
          <NoticeSearchField query={query} onQueryChange={setQuery} disabled={!hasData} />
          <SegmentedTabs
            value={tab}
            onValueChange={setTab}
            items={tabs}
            label="Filter notices by priority"
            countsFrom="sm"
          />
        </div>
      ) : null}

      <section aria-labelledby="notices-list-heading" className="space-y-4">
        <h2 id="notices-list-heading" ref={listHeadingRef} tabIndex={-1} className="sr-only">
          Notice list
        </h2>

        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {hasData
            ? `Showing ${visible.length} of ${notices.length} notice${notices.length === 1 ? "" : "s"}.`
            : ""}
        </p>

        {isRefreshError ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-sm text-foreground"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
              Couldn&apos;t refresh notices. Showing the last loaded list.
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-10 rounded-lg text-primary"
              disabled={noticesQ.isFetching}
              onClick={() => void noticesQ.refetch()}
            >
              <RotateCw
                className={cn("h-4 w-4", noticesQ.isFetching && "animate-spin")}
                aria-hidden="true"
              />
              Try again
            </Button>
          </div>
        ) : null}

        {noticesQ.isLoading ? (
          <NoticeListSkeleton />
        ) : isLoadError ? (
          <div
            role="alert"
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
            )}
          >
            <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
            <p className="font-medium text-foreground">We couldn&apos;t load notices.</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-10"
              disabled={noticesQ.isFetching}
              onClick={() => void noticesQ.refetch()}
            >
              <RotateCw
                className={cn("h-4 w-4", noticesQ.isFetching && "animate-spin")}
                aria-hidden="true"
              />
              Try again
            </Button>
          </div>
        ) : notices.length === 0 ? (
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground",
            )}
          >
            <BellOff className="h-7 w-7 text-primary" aria-hidden="true" />
            <p className="font-medium text-foreground">No notices yet</p>
            <p className="max-w-sm">Announcements from your hostel will appear here.</p>
          </div>
        ) : visible.length === 0 ? (
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground",
            )}
          >
            <SearchX className="h-7 w-7 text-primary" aria-hidden="true" />
            <p className="font-medium text-foreground">No notices match</p>
            <p className="max-w-sm">
              {hasSearch
                ? "Try a different search or another priority."
                : "There are no notices with this priority right now."}
            </p>
            {isFiltered ? (
              <Button
                type="button"
                variant="outline"
                className="mt-2 min-h-10 rounded-xl"
                onClick={clearFilters}
              >
                <FilterX className="h-4 w-4" aria-hidden="true" />
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          groups.map((group) => {
            const headingId = `notices-group-${group.key}`;
            return (
              <section key={group.key} aria-labelledby={headingId} className="space-y-2.5">
                <h3
                  id={headingId}
                  className={cn(
                    "flex items-center gap-1.5 px-1 text-sm font-semibold",
                    group.key === "pinned" ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {group.key === "pinned" ? (
                    <Pin className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : null}
                  {group.label}
                  <span className="font-normal tabular-nums">
                    <span aria-hidden="true">·</span> {group.notices.length}
                    <span className="sr-only"> notice{group.notices.length === 1 ? "" : "s"}</span>
                  </span>
                </h3>
                <ul className={NOTICE_GRID_CLASSES}>
                  {group.notices.map((n) => (
                    <NoticeCard key={n.id} notice={n} now={now} />
                  ))}
                </ul>
              </section>
            );
          })
        )}
      </section>
    </div>
  );
}

export function NoticeListSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading notices">
      <Skeleton className="h-4 w-20" />
      <div className={NOTICE_GRID_CLASSES}>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className={cn(softCardClasses, "flex gap-3 p-4 pl-5")}>
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <Skeleton className="h-4 w-2/5" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-4/5" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
