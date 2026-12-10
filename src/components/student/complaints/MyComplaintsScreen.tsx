import { useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertCircle,
  Ban,
  CircleCheck,
  ClipboardList,
  Clock,
  Eye,
  FilterX,
  MessageSquareWarning,
  PlusCircle,
  RotateCw,
  SearchX,
} from "lucide-react";

import complaintsBanner from "@/assets/illustrations/complaints-banner.webp";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import {
  HeroBanner,
  SegmentedTabs,
  softCardClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { cn } from "@/lib/utils";
import { ComplaintRow } from "./ComplaintRow";
import {
  COMPLAINT_FILTERS,
  countComplaintsByFilter,
  matchesComplaintFilter,
  type ComplaintFilter,
} from "./complaint-status";
import { complaintPriorityMeta } from "./complaint-priority";
import type { StudentSelf } from "./create-complaint";
import { ComplaintCountTile } from "./my/ComplaintCountTile";
import { ComplaintFiltersSheet } from "./my/ComplaintFiltersSheet";
import { ComplaintSearchBar } from "./my/ComplaintSearchBar";
import {
  ANY_CATEGORY,
  DEFAULT_SHEET_FILTERS,
  activeSheetFilterCount,
  categoryOptions,
  matchesComplaintSearch,
  matchesSheetFilters,
  sortComplaints,
  type MyComplaintSheetFilters,
} from "./my/my-complaints-filters";
import { useMyComplaints, type ComplaintWriteAccess } from "./queries";

export interface MyComplaintsScreenProps {
  student: StudentSelf;
  access: ComplaintWriteAccess;
}

const SEARCH_DEBOUNCE_MS = 200;

/**
 * My Complaints (/student/complaints/my): summary counts, client-side search
 * (the student's own list is small and already loaded with realtime), status
 * tabs, priority / category filters + sort, and the full complaint list.
 */
export function MyComplaintsScreen({ student, access }: MyComplaintsScreenProps) {
  const complaintsQ = useMyComplaints(student.id, student.property_id);
  const [tab, setTab] = useState<ComplaintFilter>("all");
  const [query, setQuery] = useState("");
  const [rawSheetFilters, setSheetFilters] =
    useState<MyComplaintSheetFilters>(DEFAULT_SHEET_FILTERS);
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);

  // A failed background refetch keeps the cached rows (React Query v5), so the
  // page stays usable whenever data exists; only a first-load failure is fatal.
  const hasData = complaintsQ.data !== undefined;
  const isReady = hasData;
  const isLoadError = complaintsQ.isError && !hasData;
  const isRefreshError = complaintsQ.isError && hasData;

  const complaints = useMemo(() => complaintsQ.data ?? [], [complaintsQ.data]);
  const totals = useMemo(() => countComplaintsByFilter(complaints), [complaints]);
  const categories = useMemo(() => categoryOptions(complaints), [complaints]);

  // The selected category can vanish from the options (e.g. staff recategorise
  // the only complaint in it); treat it as "All categories" so the label, the
  // sheet chips and the list stay consistent.
  const sheetFilters = useMemo<MyComplaintSheetFilters>(
    () =>
      isReady &&
      rawSheetFilters.category !== ANY_CATEGORY &&
      !categories.some((c) => c.key === rawSheetFilters.category)
        ? { ...rawSheetFilters, category: ANY_CATEGORY }
        : rawSheetFilters,
    [rawSheetFilters, categories, isReady],
  );

  // Search + sheet filters first (tab counts reflect them), then the status tab.
  const narrowed = useMemo(
    () =>
      complaints.filter(
        (c) => matchesComplaintSearch(c, debouncedQuery) && matchesSheetFilters(c, sheetFilters),
      ),
    [complaints, debouncedQuery, sheetFilters],
  );
  const tabCounts = useMemo(() => countComplaintsByFilter(narrowed), [narrowed]);
  const visible = useMemo(
    () =>
      sortComplaints(
        narrowed.filter((c) => matchesComplaintFilter(c.status, tab)),
        sheetFilters.sort,
      ),
    [narrowed, tab, sheetFilters.sort],
  );

  const hasSearch = debouncedQuery.trim().length > 0;
  const hasNarrowing =
    hasSearch ||
    sheetFilters.priority !== DEFAULT_SHEET_FILTERS.priority ||
    sheetFilters.category !== DEFAULT_SHEET_FILTERS.category;
  const isFiltered = hasNarrowing || tab !== "all";

  // The clicked "Clear filters" / "Remove filters" button unmounts once the
  // filters are gone, so move focus to the (stable) list heading instead of
  // letting it fall to <body>. The heading (not the search input) avoids
  // popping the on-screen keyboard on phones.
  const focusListHeading = () => listHeadingRef.current?.focus();

  const clearAll = () => {
    setQuery("");
    setSheetFilters(DEFAULT_SHEET_FILTERS);
    setTab("all");
    focusListHeading();
  };

  const removeSheetFilters = () => {
    setSheetFilters((f) => ({
      ...f,
      priority: DEFAULT_SHEET_FILTERS.priority,
      category: DEFAULT_SHEET_FILTERS.category,
    }));
    focusListHeading();
  };

  const tabs: ReadonlyArray<SegmentedTabItem<ComplaintFilter>> = COMPLAINT_FILTERS.map((f) => ({
    value: f.value,
    label: f.label,
    count: isReady ? tabCounts[f.value] : null,
  }));

  const activeFilterLabels: string[] = [];
  if (sheetFilters.priority !== "any") {
    activeFilterLabels.push(`${complaintPriorityMeta(sheetFilters.priority).label} priority`);
  }
  if (sheetFilters.category !== ANY_CATEGORY) {
    activeFilterLabels.push(
      categories.find((c) => c.key === sheetFilters.category)?.name ?? "Selected category",
    );
  }

  const tileValue = (n: number) => (hasData ? n : null);
  const activeCount = totals.open + totals.in_progress;

  return (
    // Desktop (`lg`): banner, counts and the raise action in the side column,
    // search + list in the main column. Phones keep banner, counts, list,
    // raise action via `order-*`.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">My Complaints</h1>

      <div className={parentColumnClasses.side}>
        <HeroBanner
          className="order-1 lg:order-none"
          variant="soft"
          tone="primary"
          title="Your Complaints"
          description="View the status, updates and resolution of your issues."
          artwork={{
            src: complaintsBanner,
            width: 720,
            height: 501,
            // Slightly narrower than the kit default so the title keeps one line on phones.
            className: "w-[45%] sm:w-2/5",
          }}
        />

        <ul
          aria-label="Complaint summary"
          aria-busy={complaintsQ.isLoading || undefined}
          className="order-2 grid grid-cols-2 gap-2 min-[360px]:grid-cols-4 sm:gap-3 lg:order-none lg:grid-cols-2"
        >
          <ComplaintCountTile
            label="Total"
            icon={ClipboardList}
            tone="primary"
            value={tileValue(totals.all)}
            isLoading={complaintsQ.isLoading}
          />
          <ComplaintCountTile
            label="Active"
            description="open or in progress"
            icon={Clock}
            tone="warning"
            value={tileValue(activeCount)}
            isLoading={complaintsQ.isLoading}
          />
          <ComplaintCountTile
            label="Resolved"
            description="resolved or closed"
            icon={CircleCheck}
            tone="success"
            value={tileValue(totals.resolved)}
            isLoading={complaintsQ.isLoading}
          />
          <ComplaintCountTile
            label="Cancelled"
            icon={Ban}
            tone="muted"
            value={tileValue(totals.cancelled)}
            isLoading={complaintsQ.isLoading}
          />
        </ul>

        {access.isLoading ? null : (
          <div className="order-4 lg:order-none">
            {access.canWrite ? (
              <Button
                asChild
                size="lg"
                className="min-h-12 w-full rounded-2xl text-base [&_svg]:size-5"
              >
                <Link to="/student/complaints" search={{ new: true }}>
                  <PlusCircle aria-hidden="true" />
                  Raise New Complaint
                </Link>
              </Button>
            ) : access.canEdit && !access.kycComplete ? (
              <KycGateNotice message="Complete your KYC to raise a new complaint." />
            ) : (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                View only: you can track your complaints, but you can&apos;t raise new ones.
              </p>
            )}
          </div>
        )}
      </div>

      <div className={parentColumnClasses.main}>
        <section
          aria-labelledby="my-complaints-list-heading"
          className="order-3 space-y-3 lg:order-none"
        >
          {/* Focus target after filters are cleared (tabIndex -1: not in the tab order). */}
          <h2
            id="my-complaints-list-heading"
            ref={listHeadingRef}
            tabIndex={-1}
            className="sr-only"
          >
            Complaint list
          </h2>

          <ComplaintSearchBar
            query={query}
            onQueryChange={setQuery}
            activeFilterCount={activeSheetFilterCount(sheetFilters)}
            onOpenFilters={() => setIsFiltersOpen(true)}
            isFiltersOpen={isFiltersOpen}
            filterButtonRef={filterButtonRef}
            disabled={!isReady}
          />

          {activeFilterLabels.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <span>
                Filtered by{" "}
                <span className="font-medium text-foreground">
                  {activeFilterLabels.join(" · ")}
                </span>
              </span>
              <button
                type="button"
                onClick={removeSheetFilters}
                className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FilterX className="h-4 w-4" aria-hidden="true" />
                Remove filters
              </button>
            </div>
          ) : null}

          <SegmentedTabs
            value={tab}
            onValueChange={setTab}
            items={tabs}
            label="Filter complaints by status"
            countsFrom="sm"
          />

          {/* Announce result changes from search / filters / tabs to screen readers. */}
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {isReady
              ? `Showing ${visible.length} of ${complaints.length} complaint${complaints.length === 1 ? "" : "s"}.`
              : ""}
          </p>

          {isRefreshError ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-sm text-foreground"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                Couldn&apos;t refresh your complaints. Showing the last loaded list.
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-10 rounded-lg text-primary"
                disabled={complaintsQ.isFetching}
                onClick={() => void complaintsQ.refetch()}
              >
                <RotateCw
                  className={cn(complaintsQ.isFetching && "animate-spin")}
                  aria-hidden="true"
                />
                Try again
              </Button>
            </div>
          ) : null}

          {complaintsQ.isLoading ? (
            <ul className="space-y-3" aria-busy="true" aria-label="Loading complaints">
              {Array.from({ length: 4 }).map((_, i) => (
                <li key={i}>
                  <Skeleton className="h-[104px] w-full rounded-2xl" />
                </li>
              ))}
            </ul>
          ) : isLoadError ? (
            <div
              role="alert"
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
              )}
            >
              <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
              <p>We couldn&apos;t load your complaints.</p>
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                disabled={complaintsQ.isFetching}
                onClick={() => void complaintsQ.refetch()}
              >
                <RotateCw
                  className={cn("h-4 w-4", complaintsQ.isFetching && "animate-spin")}
                  aria-hidden="true"
                />
                Try again
              </Button>
            </div>
          ) : complaints.length === 0 ? (
            <div
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground",
              )}
            >
              <MessageSquareWarning className="h-7 w-7 text-primary" aria-hidden="true" />
              <p className="font-medium text-foreground">No complaints yet</p>
              <p>When you raise a complaint, you can track its progress here.</p>
            </div>
          ) : visible.length === 0 ? (
            <div
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground",
              )}
            >
              <SearchX className="h-7 w-7 text-primary" aria-hidden="true" />
              <p className="font-medium text-foreground">
                {hasNarrowing ? "No complaints match" : "No complaints with this status"}
              </p>
              <p>
                {hasNarrowing
                  ? "Try a different search or remove some filters."
                  : "Pick another tab to see your other complaints."}
              </p>
              {isFiltered ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-2 min-h-10 rounded-xl"
                  onClick={clearAll}
                >
                  <FilterX className="h-4 w-4" aria-hidden="true" />
                  Clear filters
                </Button>
              ) : null}
            </div>
          ) : (
            <ul className="space-y-3">
              {visible.map((c) => (
                <ComplaintRow key={c.id} complaint={c} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <ComplaintFiltersSheet
        open={isFiltersOpen}
        onOpenChange={setIsFiltersOpen}
        value={sheetFilters}
        onValueChange={setSheetFilters}
        categories={categories}
        resultCount={visible.length}
        returnFocusRef={filterButtonRef}
      />
    </div>
  );
}
