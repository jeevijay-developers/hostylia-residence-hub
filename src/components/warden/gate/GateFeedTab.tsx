import { Activity, AlertTriangle, ChevronRight, LogIn, LogOut } from "lucide-react";

import {
  SegmentedTabs,
  TonePill,
  softCardClasses,
  toneSoftClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { cn } from "@/lib/utils";
import {
  avatarToneAt,
  formatGateDateTime,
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
    <div className="space-y-3">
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
