import { useMemo, useState } from "react";
import { ChevronRight, FilterX, UserPlus, Users } from "lucide-react";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";

import {
  SegmentedTabs,
  TonePill,
  softCardClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  formatGateClock,
  formatGateDay,
  roomOf,
  visitorStatusMeta,
  type VisitorView,
  type VisitorWithRelations,
} from "./gate-format";
import {
  GateEmptyState,
  GateQueryError,
  GateSearchInput,
  GateSkeletonList,
  GateTodayOnlyNotice,
} from "./GateListStates";
import { GATE_DESK_CARD, GateDeskEmpty, GateDeskFilter, GateDeskSkeleton } from "./GateDesktop";
import { sortGateRows, useGateDeskPage, type ClientSort } from "./gate-desk";

export interface GateVisitorsTabProps {
  view: VisitorView;
  /** Picking a view always drops the KPI's "today only" scope (as before). */
  onViewChange: (view: VisitorView) => void;
  /** "All" scoped to today (opened from the Visitors Today KPI). */
  isTodayOnly: boolean;
  onClearTodayOnly: () => void;
  counts: Record<VisitorView, number> | null;
  search: string;
  onSearchChange: (value: string) => void;
  list: VisitorWithRelations[];
  isLoading: boolean;
  error: unknown;
  isRefetching: boolean;
  onRetry: () => void;
  /** Register button (visitors_create). */
  canRegister: boolean;
  onRegister: () => void;
  onOpenDetails: (visitor: VisitorWithRelations) => void;
  /** "View all visitors" reset (view + today scope + search). */
  onShowAll: () => void;
}

const EMPTY_TITLE: Record<VisitorView, string> = {
  all: "No visitors",
  expected: "No visitors expected today",
  inside: "No visitors currently inside",
  checked_out: "No visitors checked out yet",
};

/** Visitors tab: view filter, search + Register, then the visitors table. */
export function GateVisitorsTab({
  view,
  onViewChange,
  isTodayOnly,
  onClearTodayOnly,
  counts,
  search,
  onSearchChange,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  canRegister,
  onRegister,
  onOpenDetails,
  onShowAll,
}: GateVisitorsTabProps) {
  const items: SegmentedTabItem<VisitorView>[] = [
    { value: "all", label: "All", count: counts?.all ?? null },
    { value: "expected", label: "Expected today", count: counts?.expected ?? null },
    { value: "inside", label: "Inside", count: counts?.inside ?? null },
    { value: "checked_out", label: "Checked out", count: counts?.checked_out ?? null },
  ];
  const isNarrowed = view !== "all" || isTodayOnly || !!search.trim();

  return (
    <>
      {/* Phones and tablets (below lg): unchanged. */}
      <div className="space-y-3 lg:hidden">
        <SegmentedTabs
          value={view}
          onValueChange={onViewChange}
          items={items}
          label="Filter visitors"
          countsFrom="sm"
        />
        <div className="flex items-center gap-2">
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search visitor, host, room or phone"
            label="Search visitors by name, host, room or phone"
          />
          {canRegister ? (
            <Button className="h-10 shrink-0 rounded-xl" onClick={onRegister}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              <span className="max-[380px]:sr-only">Register</span>
              <span className="sr-only"> visitor</span>
            </Button>
          ) : null}
        </div>
        {isTodayOnly && view === "all" ? (
          <GateTodayOnlyNotice text="Showing today's visitors" onClear={onClearTodayOnly} />
        ) : null}

        {isLoading ? (
          <GateSkeletonList />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load visitors"
            onRetry={onRetry}
            isRetrying={isRefetching}
          />
        ) : list.length === 0 ? (
          <GateEmptyState
            icon={Users}
            title={search.trim() ? "No visitors match your search" : EMPTY_TITLE[view]}
            description={
              !search.trim() && view === "all" && canRegister
                ? "Register a visitor when someone arrives to meet a student."
                : undefined
            }
          />
        ) : (
          <>
            <VisitorsTable list={list} onOpenDetails={onOpenDetails} />
            {isNarrowed ? (
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-border/70 bg-card text-sm font-medium text-primary transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={onShowAll}
              >
                View all visitors <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </>
        )}
      </div>

      <VisitorsDesktopCard
        view={view}
        onViewChange={onViewChange}
        items={items}
        isTodayOnly={isTodayOnly}
        onClearTodayOnly={onClearTodayOnly}
        search={search}
        onSearchChange={onSearchChange}
        list={list}
        isLoading={isLoading}
        error={error}
        isRefetching={isRefetching}
        onRetry={onRetry}
        canRegister={canRegister}
        onRegister={onRegister}
        onOpenDetails={onOpenDetails}
        onShowAll={onShowAll}
        isNarrowed={isNarrowed}
      />
    </>
  );
}

/**
 * Visitors as a compact table on every size. Phones (below md): Visitor (sticky,
 * with purpose) · Host · In / Out · Status · open; the container scrolls
 * sideways inside the card at 360px rather than stretching the page. md+: Phone,
 * Expected, In and Out get their own columns. The row and its chevron button
 * both open the details dialog (Check IN / OUT lives there, as before).
 */
function VisitorsTable({
  list,
  onOpenDetails,
}: {
  list: VisitorWithRelations[];
  onOpenDetails: (visitor: VisitorWithRelations) => void;
}) {
  const stickyCell = "max-md:sticky max-md:left-0 max-md:z-10 max-md:bg-card max-md:border-r";
  return (
    <div className={cn(softCardClasses, "overflow-hidden")}>
      <Table className="text-xs sm:text-sm">
        <caption className="sr-only">
          Visitors. Select a visitor to see details and check them in or out.
        </caption>
        <TableHeader>
          <TableRow className="bg-muted hover:bg-muted">
            <TableHead
              className={cn("min-w-[8.5rem] pl-3 text-xs sm:pl-4", stickyCell, "max-md:bg-muted")}
            >
              Visitor
            </TableHead>
            <TableHead className="min-w-[7.5rem] text-xs">Host</TableHead>
            <TableHead className="text-xs max-md:hidden">Phone</TableHead>
            <TableHead className="text-xs max-lg:hidden">Expected</TableHead>
            <TableHead className="min-w-[5.5rem] text-xs md:hidden">In / Out</TableHead>
            <TableHead className="text-xs max-md:hidden">In</TableHead>
            <TableHead className="text-xs max-md:hidden">Out</TableHead>
            <TableHead className="text-xs">Status</TableHead>
            <TableHead className="w-12 pr-2 text-xs">
              <span className="sr-only">Open</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.map((v) => {
            const room = roomOf(v.students?.allocations);
            const status = visitorStatusMeta(v.status);
            return (
              <TableRow
                key={v.id}
                className="group cursor-pointer"
                onClick={() => onOpenDetails(v)}
              >
                <TableCell
                  className={cn("py-2.5 pl-3 sm:pl-4", stickyCell, "max-md:group-hover:bg-muted")}
                >
                  {/* Width caps live on the blocks: td max-width is ignored in auto table layout. */}
                  <span className="block max-w-[9rem] truncate font-semibold text-foreground md:max-w-[16rem]">
                    {v.name}
                  </span>
                  <span className="block max-w-[9rem] truncate text-xs text-muted-foreground md:max-w-[16rem]">
                    {v.purpose}
                  </span>
                </TableCell>
                <TableCell className="py-2.5">
                  <span className="block max-w-[9rem] truncate text-foreground md:max-w-[14rem]">
                    {v.students?.full_name ?? "—"}
                  </span>
                  {room ? (
                    <span className="block max-w-[9rem] truncate text-xs text-muted-foreground md:max-w-[14rem]">
                      Room {room}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="whitespace-nowrap py-2.5 tabular-nums text-muted-foreground max-md:hidden">
                  {v.phone}
                </TableCell>
                <TableCell className="py-2.5 max-lg:hidden">
                  <TimeStack iso={v.expected_at} />
                </TableCell>
                <TableCell className="whitespace-nowrap py-2.5 tabular-nums md:hidden">
                  <span className="block">
                    <span className="text-muted-foreground">In </span>
                    <span className="text-foreground">
                      {v.checked_in_at ? formatGateClock(v.checked_in_at) : "—"}
                    </span>
                  </span>
                  <span className="block">
                    <span className="text-muted-foreground">Out </span>
                    <span className="text-foreground">
                      {v.checked_out_at ? formatGateClock(v.checked_out_at) : "—"}
                    </span>
                  </span>
                </TableCell>
                <TableCell className="py-2.5 max-md:hidden">
                  <TimeStack iso={v.checked_in_at} />
                </TableCell>
                <TableCell className="py-2.5 max-md:hidden">
                  <TimeStack iso={v.checked_out_at} />
                </TableCell>
                <TableCell className="py-2.5">
                  <TonePill tone={status.tone} icon={status.icon}>
                    {status.label}
                  </TonePill>
                </TableCell>
                <TableCell className="py-1 pr-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 rounded-xl text-muted-foreground"
                    aria-label={`Open ${v.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDetails(v);
                    }}
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** "5:38 pm" over "20 Nov", or a dash. */
function TimeStack({ iso }: { iso: string | null }) {
  if (!iso) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="block whitespace-nowrap leading-tight tabular-nums">
      <span className="block text-foreground">{formatGateClock(iso)}</span>
      <span className="block text-xs text-muted-foreground">{formatGateDay(iso)}</span>
    </span>
  );
}

/* ---------------------------------------------------------- desktop (lg+) */

type VisitorSortKey = "registered" | "expected" | "in" | "out";

const VISITOR_SORT_ACCESSORS: Record<
  VisitorSortKey,
  (v: VisitorWithRelations) => string | null | undefined
> = {
  registered: (v) => v.created_at,
  expected: (v) => v.expected_at,
  in: (v) => v.checked_in_at,
  out: (v) => v.checked_out_at,
};

/**
 * lg+: the visitors in a reference card — ModuleCardTitle + Register, view
 * chips with counts + search, then a sortable, paged table. A row (or its
 * chevron) opens the same details dialog, where Check IN / OUT lives.
 */
function VisitorsDesktopCard({
  view,
  onViewChange,
  items,
  isTodayOnly,
  onClearTodayOnly,
  search,
  onSearchChange,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  canRegister,
  onRegister,
  onOpenDetails,
  onShowAll,
  isNarrowed,
}: Omit<GateVisitorsTabProps, "counts"> & {
  items: SegmentedTabItem<VisitorView>[];
  isNarrowed: boolean;
}) {
  // created_at desc is the server's own order, so the default view is unchanged.
  const [sort, setSort] = useState<ClientSort<VisitorSortKey>>({ key: "registered", dir: "desc" });
  const sorted = useMemo(() => sortGateRows(list, sort, VISITOR_SORT_ACCESSORS), [list, sort]);
  const paging = useGateDeskPage(
    sorted,
    `${view}|${isTodayOnly}|${search}|${sort.key}|${sort.dir}`,
  );
  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir,
    onSort: (key: VisitorSortKey, dir: SortDir) => setSort({ key, dir }),
  };

  return (
    <Card className={cn("hidden lg:block", GATE_DESK_CARD)}>
      <CardHeader className="space-y-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ModuleCardTitle
            icon={Users}
            title="Visitors"
            count={isLoading || error ? null : list.length}
            description="Select a visitor to see details and check them in or out"
          />
          {canRegister ? (
            <Button className="h-10 gap-2 rounded-xl px-4 font-semibold" onClick={onRegister}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Register visitor
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <GateDeskFilter
            value={view}
            onChange={onViewChange}
            items={items.map((i) => ({ value: i.value, label: i.label, count: i.count }))}
            label="Filter visitors"
          />
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search visitor, host, room or phone"
            label="Search visitors by name, host, room or phone"
            className="min-w-56 max-w-sm"
          />
          {isNarrowed ? (
            <Button variant="ghost" className="h-10 gap-2 rounded-xl" onClick={onShowAll}>
              <FilterX className="h-4 w-4" aria-hidden="true" />
              View all visitors
            </Button>
          ) : null}
        </div>
        {isTodayOnly && view === "all" ? (
          <GateTodayOnlyNotice text="Showing today's visitors" onClear={onClearTodayOnly} />
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <GateDeskSkeleton />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load visitors"
            onRetry={onRetry}
            isRetrying={isRefetching}
            className="border-0 shadow-none"
          />
        ) : list.length === 0 ? (
          <GateDeskEmpty
            icon={Users}
            title={search.trim() ? "No visitors match your search" : EMPTY_TITLE[view]}
            description={
              !search.trim() && view === "all" && canRegister
                ? "Register a visitor when someone arrives to meet a student."
                : undefined
            }
          />
        ) : (
          <>
            <Table>
              <caption className="sr-only">
                Visitors. Select a visitor to see details and check them in or out.
              </caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Visitor</TableHead>
                  <TableHead>Host</TableHead>
                  <TableHead>Phone</TableHead>
                  <SortableHead label="Expected" sortKey="expected" {...sortProps} />
                  <SortableHead label="In" sortKey="in" {...sortProps} />
                  <SortableHead label="Out" sortKey="out" {...sortProps} />
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[1%] text-right">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paging.rows.map((v) => {
                  const room = roomOf(v.students?.allocations);
                  const status = visitorStatusMeta(v.status);
                  return (
                    <TableRow
                      key={v.id}
                      className="cursor-pointer"
                      onClick={() => onOpenDetails(v)}
                    >
                      <TableCell>
                        <span className="block max-w-[16rem] truncate font-medium text-foreground">
                          {v.name}
                        </span>
                        <span className="block max-w-[16rem] truncate text-xs text-muted-foreground">
                          {v.purpose}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="block max-w-[14rem] truncate text-foreground">
                          {v.students?.full_name ?? "—"}
                        </span>
                        {room ? (
                          <span className="block text-xs text-muted-foreground">Room {room}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                        {v.phone}
                      </TableCell>
                      <TableCell>
                        <TimeStack iso={v.expected_at} />
                      </TableCell>
                      <TableCell>
                        <TimeStack iso={v.checked_in_at} />
                      </TableCell>
                      <TableCell>
                        <TimeStack iso={v.checked_out_at} />
                      </TableCell>
                      <TableCell>
                        <TonePill tone={status.tone} icon={status.icon}>
                          {status.label}
                        </TonePill>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8 rounded-lg"
                          aria-label={`Open ${v.name}`}
                          title="View details"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDetails(v);
                          }}
                        >
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {paging.total > paging.pageSize ? (
              <div className="mt-2 border-t border-border/60 pt-2">
                <PaginationBar
                  page={paging.page}
                  pageSize={paging.pageSize}
                  total={paging.total}
                  onPageChange={paging.setPage}
                />
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
