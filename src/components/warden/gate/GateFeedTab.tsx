import { useMemo, useState } from "react";
import { Activity, AlertTriangle, ChevronRight, FilterX, LogIn, LogOut } from "lucide-react";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";

import {
  SegmentedTabs,
  TonePill,
  softCardClasses,
  toneSoftClasses,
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
  avatarToneAt,
  formatGateClock,
  formatGateDateTime,
  formatGateDay,
  initialsOf,
  roomOf,
  type FeedEvent,
  type FeedFilter,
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

export interface GateFeedTabProps {
  filter: FeedFilter;
  /** Picking a filter always drops the KPI's "today only" scope (as before). */
  onFilterChange: (filter: FeedFilter) => void;
  /** Opened from a Today's Entries / Exits KPI. */
  isTodayOnly: boolean;
  onClearTodayOnly: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  list: FeedEvent[];
  isLoading: boolean;
  error: unknown;
  isRefetching: boolean;
  onRetry: () => void;
  /** "View all activity" reset (filter + today scope + search). */
  onShowAll: () => void;
}

const FILTER_ITEMS: SegmentedTabItem<FeedFilter>[] = [
  { value: "all", label: "All" },
  { value: "entry", label: "Entry" },
  { value: "exit", label: "Exit" },
  { value: "alerts", label: "Late" },
];

/** Live Feed tab: entry / exit / late filter, name search, newest gate events first. */
export function GateFeedTab({
  filter,
  onFilterChange,
  isTodayOnly,
  onClearTodayOnly,
  search,
  onSearchChange,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  onShowAll,
}: GateFeedTabProps) {
  return (
    <>
      {/* Phones and tablets (below lg): unchanged. */}
      <div className="space-y-3 lg:hidden">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <SegmentedTabs
            value={filter}
            onValueChange={onFilterChange}
            items={FILTER_ITEMS}
            label="Filter gate activity"
            className="md:w-auto md:shrink-0"
          />
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search by name"
            label="Search gate activity by name"
          />
        </div>
        {isTodayOnly ? (
          <GateTodayOnlyNotice
            text={
              filter === "entry"
                ? "Showing today's entries"
                : filter === "exit"
                  ? "Showing today's exits"
                  : "Showing today's activity"
            }
            onClear={onClearTodayOnly}
          />
        ) : null}

        {isLoading ? (
          <GateSkeletonList rows={3} />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load gate activity"
            onRetry={onRetry}
            isRetrying={isRefetching}
          />
        ) : list.length === 0 ? (
          <GateEmptyState
            icon={Activity}
            title={
              search.trim() || filter !== "all" || isTodayOnly
                ? "No activity matches your filters"
                : "No live activity yet"
            }
            description={
              search.trim() || filter !== "all" || isTodayOnly
                ? undefined
                : "Entries and exits recorded at the gate appear here as they happen."
            }
          />
        ) : (
          <>
            <ul className={cn(softCardClasses, "divide-y divide-border/60 overflow-hidden")}>
              {list.map((ev, i) => (
                <FeedEventRow key={ev.id} event={ev} avatarIndex={i} />
              ))}
            </ul>
            {filter !== "all" || search.trim() ? (
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-border/70 bg-card text-sm font-medium text-primary transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={onShowAll}
              >
                View all activity <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </>
        )}
      </div>

      <FeedDesktopCard
        filter={filter}
        onFilterChange={onFilterChange}
        isTodayOnly={isTodayOnly}
        onClearTodayOnly={onClearTodayOnly}
        search={search}
        onSearchChange={onSearchChange}
        list={list}
        isLoading={isLoading}
        error={error}
        isRefetching={isRefetching}
        onRetry={onRetry}
        onShowAll={onShowAll}
      />
    </>
  );
}

function FeedEventRow({ event, avatarIndex }: { event: FeedEvent; avatarIndex: number }) {
  const isVisitorEvent = !!event.visitors;
  const name = event.students?.full_name ?? event.visitors?.name ?? "—";
  const room = roomOf(event.students?.allocations) ?? roomOf(event.visitors?.students?.allocations);
  const hostName = isVisitorEvent ? event.visitors?.students?.full_name : undefined;
  const isEntry = event.direction === "IN";
  const detail = [
    isVisitorEvent ? "Visitor" : null,
    isVisitorEvent && event.visitors?.phone ? event.visitors.phone : null,
    isVisitorEvent && hostName ? `Host: ${hostName}` : null,
    room ? `Room ${room}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <span
        aria-hidden="true"
        className={cn(
          "grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-semibold",
          toneSoftClasses[avatarToneAt(avatarIndex)],
        )}
      >
        {initialsOf(name)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="min-w-0 truncate text-sm font-semibold text-foreground">{name}</p>
        </div>
        {detail ? <p className="truncate text-xs text-muted-foreground">{detail}</p> : null}
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatGateDateTime(event.event_at)}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <TonePill tone={isEntry ? "success" : "muted"} icon={isEntry ? LogIn : LogOut}>
          {isEntry ? "Entry" : "Exit"}
        </TonePill>
        {event.is_late ? (
          <TonePill tone="danger" icon={AlertTriangle}>
            Late
          </TonePill>
        ) : null}
      </div>
    </li>
  );
}

/* ---------------------------------------------------------- desktop (lg+) */

const FEED_SORT_ACCESSORS = { time: (e: FeedEvent) => e.event_at };

/**
 * lg+: the live feed in a reference card — ModuleCardTitle, filter chips +
 * search, then a paged table of gate events (person, type, room / host, time,
 * direction and a Late flag). Newest first by default, as the server orders it.
 */
function FeedDesktopCard({
  filter,
  onFilterChange,
  isTodayOnly,
  onClearTodayOnly,
  search,
  onSearchChange,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  onShowAll,
}: GateFeedTabProps) {
  const [sort, setSort] = useState<ClientSort<"time">>({ key: "time", dir: "desc" });
  const sorted = useMemo(() => sortGateRows(list, sort, FEED_SORT_ACCESSORS), [list, sort]);
  const paging = useGateDeskPage(sorted, `${filter}|${isTodayOnly}|${search}|${sort.dir}`);
  const isFiltered = !!search.trim() || filter !== "all" || isTodayOnly;

  return (
    <Card className={cn("hidden lg:block", GATE_DESK_CARD)}>
      <CardHeader className="space-y-4 pb-3">
        <ModuleCardTitle
          icon={Activity}
          title="Live feed"
          count={isLoading || error ? null : list.length}
          description="Entries and exits recorded at the gate, newest first"
        />
        <div className="flex flex-wrap items-center gap-2">
          <GateDeskFilter
            value={filter}
            onChange={onFilterChange}
            items={FILTER_ITEMS.map((i) => ({ value: i.value, label: i.label }))}
            label="Filter gate activity"
          />
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search by name"
            label="Search gate activity by name"
            className="min-w-56 max-w-sm"
          />
          {filter !== "all" || search.trim() ? (
            <Button variant="ghost" className="h-10 gap-2 rounded-xl" onClick={onShowAll}>
              <FilterX className="h-4 w-4" aria-hidden="true" />
              View all activity
            </Button>
          ) : null}
        </div>
        {isTodayOnly ? (
          <GateTodayOnlyNotice
            text={
              filter === "entry"
                ? "Showing today's entries"
                : filter === "exit"
                  ? "Showing today's exits"
                  : "Showing today's activity"
            }
            onClear={onClearTodayOnly}
          />
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <GateDeskSkeleton />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load gate activity"
            onRetry={onRetry}
            isRetrying={isRefetching}
            className="border-0 shadow-none"
          />
        ) : list.length === 0 ? (
          <GateDeskEmpty
            icon={Activity}
            title={isFiltered ? "No activity matches your filters" : "No live activity yet"}
            description={
              isFiltered
                ? undefined
                : "Entries and exits recorded at the gate appear here as they happen."
            }
          />
        ) : (
          <>
            <Table>
              <caption className="sr-only">Gate entries and exits.</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Person</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Room / host</TableHead>
                  <SortableHead
                    label="Time"
                    sortKey="time"
                    activeKey={sort.key}
                    dir={sort.dir}
                    onSort={(key, dir: SortDir) => setSort({ key, dir })}
                  />
                  <TableHead>Direction</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paging.rows.map((ev, i) => (
                  <FeedEventTableRow
                    key={ev.id}
                    event={ev}
                    avatarIndex={paging.page * paging.pageSize + i}
                  />
                ))}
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

function FeedEventTableRow({ event, avatarIndex }: { event: FeedEvent; avatarIndex: number }) {
  const isVisitorEvent = !!event.visitors;
  const name = event.students?.full_name ?? event.visitors?.name ?? "—";
  const room = roomOf(event.students?.allocations) ?? roomOf(event.visitors?.students?.allocations);
  const hostName = isVisitorEvent ? event.visitors?.students?.full_name : undefined;
  const isEntry = event.direction === "IN";

  return (
    <TableRow>
      <TableCell>
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold",
              toneSoftClasses[avatarToneAt(avatarIndex)],
            )}
          >
            {initialsOf(name)}
          </span>
          <span className="min-w-0">
            <span className="block max-w-[16rem] truncate font-medium text-foreground">{name}</span>
            {isVisitorEvent && event.visitors?.phone ? (
              <span className="block text-xs tabular-nums text-muted-foreground">
                {event.visitors.phone}
              </span>
            ) : null}
          </span>
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">
        {isVisitorEvent ? "Visitor" : "Student"}
      </TableCell>
      <TableCell>
        <span className="block whitespace-nowrap text-foreground">
          {room ? `Room ${room}` : "—"}
        </span>
        {hostName ? (
          <span className="block max-w-[14rem] truncate text-xs text-muted-foreground">
            Host: {hostName}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">
        <span className="block text-foreground">{formatGateClock(event.event_at)}</span>
        <span className="block text-xs text-muted-foreground">{formatGateDay(event.event_at)}</span>
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-1.5">
          <TonePill tone={isEntry ? "success" : "muted"} icon={isEntry ? LogIn : LogOut}>
            {isEntry ? "Entry" : "Exit"}
          </TonePill>
          {event.is_late ? (
            <TonePill tone="danger" icon={AlertTriangle}>
              Late
            </TonePill>
          ) : null}
        </span>
      </TableCell>
    </TableRow>
  );
}
