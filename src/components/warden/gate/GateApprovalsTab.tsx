import { useMemo, useState } from "react";
import {
  Check,
  DoorOpen,
  Eye,
  FileText,
  Inbox,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  X,
} from "lucide-react";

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
  formatGateDateTime,
  initialsOf,
  passStatusMeta,
  roomOf,
  type ApprovalFilter,
  type PassWithStudent,
} from "./gate-format";
import {
  GateEmptyState,
  GateQueryError,
  GateSearchInput,
  GateSkeletonList,
} from "./GateListStates";
import { GATE_DESK_CARD, GateDeskEmpty, GateDeskFilter, GateDeskSkeleton } from "./GateDesktop";
import { sortGateRows, useGateDeskPage, type ClientSort } from "./gate-desk";

export interface GateApprovalsTabProps {
  filter: ApprovalFilter;
  onFilterChange: (filter: ApprovalFilter) => void;
  search: string;
  onSearchChange: (value: string) => void;
  /** The pending count (Approvals KPI); null while loading. */
  pendingCount: number | null;
  list: PassWithStudent[];
  isLoading: boolean;
  error: unknown;
  isRefetching: boolean;
  onRetry: () => void;
  /** Approve / Reject shown (Pending filter + gate_passes_edit). */
  canDecide: boolean;
  /** The decision being saved, if any. */
  deciding: { passId: string; decision: "APPROVED" | "REJECTED" } | null;
  onDecide: (pass: PassWithStudent, decision: "APPROVED" | "REJECTED") => void;
  onOpenDetails: (pass: PassWithStudent) => void;
}

/** Approvals tab: status filter + search, then one card per gate-pass request. */
export function GateApprovalsTab({
  filter,
  onFilterChange,
  search,
  onSearchChange,
  pendingCount,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  canDecide,
  deciding,
  onDecide,
  onOpenDetails,
}: GateApprovalsTabProps) {
  const filterItems: SegmentedTabItem<ApprovalFilter>[] = [
    { value: "PENDING", label: "Pending", count: pendingCount },
    { value: "APPROVED", label: "Approved" },
    { value: "REJECTED", label: "Rejected" },
    { value: "EXPIRED", label: "Expired" },
  ];

  return (
    <>
      {/* Phones and tablets (below lg): the card list, unchanged. */}
      <div className="space-y-3 lg:hidden">
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <SegmentedTabs
            value={filter}
            onValueChange={onFilterChange}
            items={filterItems}
            label="Filter gate passes by status"
            className="md:w-auto md:shrink-0"
          />
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search by student or room"
            label="Search gate passes by student or room"
          />
        </div>

        {isLoading ? (
          <GateSkeletonList className="lg:grid-cols-2" />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load gate passes"
            onRetry={onRetry}
            isRetrying={isRefetching}
          />
        ) : list.length === 0 ? (
          <GateEmptyState
            icon={Inbox}
            title={
              search.trim()
                ? "No gate passes match your search"
                : filter === "PENDING"
                  ? "No pending approvals"
                  : `No ${filter.toLowerCase()} passes`
            }
            description={
              search.trim()
                ? "Try another name or room number."
                : filter === "PENDING"
                  ? "New gate-pass requests from students show up here."
                  : undefined
            }
          />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {list.map((p) => (
              <ApprovalCard
                key={p.id}
                pass={p}
                canDecide={canDecide}
                decidingNow={deciding?.passId === p.id ? deciding.decision : null}
                isAnyDeciding={deciding !== null}
                onDecide={onDecide}
                onOpenDetails={onOpenDetails}
              />
            ))}
          </ul>
        )}
      </div>

      <ApprovalsDesktopCard
        filter={filter}
        onFilterChange={onFilterChange}
        filterItems={filterItems}
        search={search}
        onSearchChange={onSearchChange}
        list={list}
        isLoading={isLoading}
        error={error}
        isRefetching={isRefetching}
        onRetry={onRetry}
        canDecide={canDecide}
        deciding={deciding}
        onDecide={onDecide}
        onOpenDetails={onOpenDetails}
      />
    </>
  );
}

function ApprovalCard({
  pass,
  canDecide,
  decidingNow,
  isAnyDeciding,
  onDecide,
  onOpenDetails,
}: {
  pass: PassWithStudent;
  canDecide: boolean;
  decidingNow: "APPROVED" | "REJECTED" | null;
  isAnyDeciding: boolean;
  onDecide: (pass: PassWithStudent, decision: "APPROVED" | "REJECTED") => void;
  onOpenDetails: (pass: PassWithStudent) => void;
}) {
  const status = passStatusMeta(pass.status);
  const name = pass.students?.full_name ?? "Student";
  const room = roomOf(pass.students?.allocations);
  const destination = pass.destination?.trim();

  return (
    <li className={cn(softCardClasses, "@container flex flex-col gap-3 p-4")}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-warning/10 text-sm font-semibold text-warning"
        >
          {initialsOf(pass.students?.full_name ?? pass.pass_number)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
            <p className="min-w-0 truncate font-semibold text-foreground">{name}</p>
            <TonePill tone={status.tone} icon={status.icon} className="shrink-0">
              {status.label}
            </TonePill>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            <span className="font-mono">{pass.pass_number}</span>
            {room ? ` · Room ${room}` : ""}
          </p>
        </div>
      </div>

      <dl className="grid gap-1.5 text-sm">
        <div className="flex items-start gap-2 text-muted-foreground">
          <dt className="sr-only">Reason</dt>
          <FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <dd className="line-clamp-2 min-w-0 text-foreground">{pass.reason}</dd>
        </div>
        {destination ? (
          <div className="flex items-start gap-2 text-muted-foreground">
            <dt className="sr-only">Destination</dt>
            <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <dd className="min-w-0 truncate">{destination}</dd>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <div className="flex min-w-0 items-center gap-2 rounded-xl bg-muted/50 px-2.5 py-2">
            <LogOut className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Out</dt>
              <dd className="truncate text-xs font-medium tabular-nums text-foreground">
                {formatGateDateTime(pass.out_at)}
              </dd>
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-2 rounded-xl bg-muted/50 px-2.5 py-2">
            <LogIn className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Back by</dt>
              <dd className="truncate text-xs font-medium tabular-nums text-foreground">
                {formatGateDateTime(pass.expected_in_at)}
              </dd>
            </div>
          </div>
        </div>
      </dl>

      {/* Narrow cards (phones, the lg two-column grid) can't fit three labelled buttons in a
          row, so Details takes its own row there and Reject / Approve share the next one. */}
      <div className={cn("grid gap-2", canDecide ? "grid-cols-2 @sm:grid-cols-3" : "grid-cols-1")}>
        <Button
          variant="outline"
          className={cn("h-10 min-w-0 rounded-xl px-3", canDecide && "col-span-2 @sm:col-span-1")}
          onClick={() => onOpenDetails(pass)}
          aria-label={`Details for ${pass.pass_number}`}
        >
          <Eye className="h-4 w-4" aria-hidden="true" />
          Details
        </Button>
        {canDecide ? (
          <>
            <Button
              variant="outline"
              className="h-10 min-w-0 rounded-xl border-destructive/30 px-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={isAnyDeciding}
              onClick={() => onDecide(pass, "REJECTED")}
              aria-label={`Reject ${pass.pass_number} for ${name}`}
            >
              {decidingNow === "REJECTED" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <X className="h-4 w-4" aria-hidden="true" />
              )}
              Reject
            </Button>
            <Button
              className="h-10 min-w-0 rounded-xl px-3"
              disabled={isAnyDeciding}
              onClick={() => onDecide(pass, "APPROVED")}
              aria-label={`Approve ${pass.pass_number} for ${name}`}
            >
              {decidingNow === "APPROVED" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" aria-hidden="true" />
              )}
              Approve
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

/* ---------------------------------------------------------- desktop (lg+) */

type ApprovalSortKey = "requested" | "out" | "back";

const APPROVAL_SORT_ACCESSORS: Record<ApprovalSortKey, (p: PassWithStudent) => string | null> = {
  requested: (p) => p.created_at,
  out: (p) => p.out_at,
  back: (p) => p.expected_in_at,
};

/**
 * lg+: the same requests as a reference card — ModuleCardTitle header, status
 * chips + search, then a sortable, paged table (pass no., student / room,
 * reason / destination, out / back times, status, actions). Same callbacks as
 * the phone cards, so approve / reject / details behave identically.
 */
function ApprovalsDesktopCard({
  filter,
  onFilterChange,
  filterItems,
  search,
  onSearchChange,
  list,
  isLoading,
  error,
  isRefetching,
  onRetry,
  canDecide,
  deciding,
  onDecide,
  onOpenDetails,
}: Omit<GateApprovalsTabProps, "pendingCount"> & {
  filterItems: SegmentedTabItem<ApprovalFilter>[];
}) {
  // created_at desc is the server's own order, so the default view is unchanged.
  const [sort, setSort] = useState<ClientSort<ApprovalSortKey>>({ key: "requested", dir: "desc" });
  const sorted = useMemo(() => sortGateRows(list, sort, APPROVAL_SORT_ACCESSORS), [list, sort]);
  const paging = useGateDeskPage(sorted, `${filter}|${search}|${sort.key}|${sort.dir}`);
  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir,
    onSort: (key: ApprovalSortKey, dir: SortDir) => setSort({ key, dir }),
  };
  const emptyTitle = search.trim()
    ? "No gate passes match your search"
    : filter === "PENDING"
      ? "No pending approvals"
      : `No ${filter.toLowerCase()} passes`;

  return (
    <Card className={cn("hidden lg:block", GATE_DESK_CARD)}>
      <CardHeader className="space-y-4 pb-3">
        <ModuleCardTitle
          icon={DoorOpen}
          title="Gate pass requests"
          count={isLoading || error ? null : list.length}
          description={
            canDecide
              ? "Approve or reject students' requests to leave the hostel"
              : "Students' requests to leave the hostel"
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <GateDeskFilter
            value={filter}
            onChange={onFilterChange}
            items={filterItems.map((i) => ({ value: i.value, label: i.label, count: i.count }))}
            label="Filter gate passes by status"
          />
          <GateSearchInput
            value={search}
            onChange={onSearchChange}
            placeholder="Search by student or room"
            label="Search gate passes by student or room"
            className="min-w-56 max-w-sm"
          />
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <GateDeskSkeleton />
        ) : error ? (
          <GateQueryError
            error={error}
            title="Couldn't load gate passes"
            onRetry={onRetry}
            isRetrying={isRefetching}
            className="border-0 shadow-none"
          />
        ) : list.length === 0 ? (
          <GateDeskEmpty
            icon={Inbox}
            title={emptyTitle}
            description={
              search.trim()
                ? "Try another name or room number."
                : filter === "PENDING"
                  ? "New gate-pass requests from students show up here."
                  : undefined
            }
          />
        ) : (
          <>
            <Table>
              <caption className="sr-only">
                Gate pass requests. Open a request to see its full details.
              </caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Pass no.</TableHead>
                  <TableHead>Student</TableHead>
                  <TableHead>Reason / destination</TableHead>
                  <SortableHead label="Out" sortKey="out" {...sortProps} />
                  <SortableHead label="Back by" sortKey="back" {...sortProps} />
                  <SortableHead label="Requested" sortKey="requested" {...sortProps} />
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[1%] text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paging.rows.map((p) => (
                  <ApprovalTableRow
                    key={p.id}
                    pass={p}
                    canDecide={canDecide}
                    decidingNow={deciding?.passId === p.id ? deciding.decision : null}
                    isAnyDeciding={deciding !== null}
                    onDecide={onDecide}
                    onOpenDetails={onOpenDetails}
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

function ApprovalTableRow({
  pass,
  canDecide,
  decidingNow,
  isAnyDeciding,
  onDecide,
  onOpenDetails,
}: {
  pass: PassWithStudent;
  canDecide: boolean;
  decidingNow: "APPROVED" | "REJECTED" | null;
  isAnyDeciding: boolean;
  onDecide: (pass: PassWithStudent, decision: "APPROVED" | "REJECTED") => void;
  onOpenDetails: (pass: PassWithStudent) => void;
}) {
  const status = passStatusMeta(pass.status);
  const name = pass.students?.full_name ?? "Student";
  const room = roomOf(pass.students?.allocations);
  const destination = pass.destination?.trim();

  return (
    <TableRow className="cursor-pointer" onClick={() => onOpenDetails(pass)}>
      <TableCell>
        <span className="inline-flex rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
          {pass.pass_number}
        </span>
      </TableCell>
      <TableCell>
        <span className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-warning/10 text-xs font-semibold text-warning"
          >
            {initialsOf(pass.students?.full_name ?? pass.pass_number)}
          </span>
          <span className="min-w-0">
            <span className="block max-w-[14rem] truncate font-medium text-foreground">{name}</span>
            <span className="block text-xs text-muted-foreground">
              {room ? `Room ${room}` : "No room"}
            </span>
          </span>
        </span>
      </TableCell>
      <TableCell>
        <span className="block max-w-[16rem] truncate text-foreground" title={pass.reason}>
          {pass.reason}
        </span>
        {destination ? (
          <span className="flex max-w-[16rem] items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{destination}</span>
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-foreground">
        {formatGateDateTime(pass.out_at)}
      </TableCell>
      <TableCell className="whitespace-nowrap tabular-nums text-foreground">
        {formatGateDateTime(pass.expected_in_at)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
        {formatGateDateTime(pass.created_at)}
      </TableCell>
      <TableCell>
        <TonePill tone={status.tone} icon={status.icon}>
          {status.label}
        </TonePill>
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8 rounded-lg"
            onClick={() => onOpenDetails(pass)}
            aria-label={`Details for ${pass.pass_number}`}
            title="View details"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
          </Button>
          {canDecide ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className="h-8 rounded-lg border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={isAnyDeciding}
                onClick={() => onDecide(pass, "REJECTED")}
                aria-label={`Reject ${pass.pass_number} for ${name}`}
              >
                {decidingNow === "REJECTED" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <X className="h-4 w-4" aria-hidden="true" />
                )}
                Reject
              </Button>
              <Button
                size="sm"
                className="h-8 rounded-lg"
                disabled={isAnyDeciding}
                onClick={() => onDecide(pass, "APPROVED")}
                aria-label={`Approve ${pass.pass_number} for ${name}`}
              >
                {decidingNow === "APPROVED" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-4 w-4" aria-hidden="true" />
                )}
                Approve
              </Button>
            </>
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  );
}
