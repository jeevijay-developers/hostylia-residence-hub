import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleDot,
  Columns3,
  Eye,
  Flame,
  LayoutList,
  MoreHorizontal,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";

import {
  ComplaintCategoryChip,
  ComplaintNumberPill,
  ComplaintPriorityPill,
  ComplaintSlaPill,
  ComplaintSlaText,
  ComplaintStatusPill,
} from "@/components/hostel/complaints/ComplaintBadges";
import {
  SLA_TONE,
  categoryIcon,
  STATUS_META,
  TARGET_LABEL,
  assignActionLabel,
  useStatusTargets,
  type StatusTarget,
} from "@/components/hostel/complaints/complaint-display";
import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  canAssignComplaintWarden,
  complaintLocation,
  type ComplaintsPermissions,
} from "@/lib/complaints-access";
import {
  COMPLAINT_PAGE,
  SORT_PRESETS,
  STATUS_FILTERS,
  complaintSla,
  formatRaised,
  useComplaintCount,
  useKanbanColumn,
  usePropertyComplaintsPage,
  type ComplaintFilters,
  type ComplaintListRow,
  type ComplaintSort,
  type ComplaintSortKey,
  type PropertyComplaint,
  type StatusFilter,
} from "@/lib/property-complaints";
import { cn } from "@/lib/utils";

export interface BoardActions {
  onOpen: (c: PropertyComplaint) => void;
  /** Assign / reassign the warden (complaints are never edited — CMP1). */
  onAssign: (c: PropertyComplaint) => void;
  onStatus: (c: PropertyComplaint, target: StatusTarget) => void;
  /** Display name of the assigned staff member ("You" for the caller), or null when unknown. */
  assigneeName: (userId: string | null) => string | null;
}

export type ComplaintsView = "list" | "kanban";

function studentLine(c: PropertyComplaint, permissions: ComplaintsPermissions) {
  const who = c.is_anonymous ? "Anonymous student" : (c.student_full_name ?? "—");
  const { room } = complaintLocation(permissions, c);
  return room ? `${who} · ${room}` : who;
}

/** The actions menu (View / Assign warden / status moves) shared by table rows and Kanban cards. */
function ComplaintActionsMenu({
  c,
  actions,
  permissions,
  triggerClassName,
}: {
  c: PropertyComplaint;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
  triggerClassName?: string;
}) {
  const targets = useStatusTargets(c, permissions);
  const canAssign = canAssignComplaintWarden(permissions, c);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className={cn("h-8 w-8 rounded-lg", triggerClassName)}
          aria-label={`Actions for ${c.complaint_number}`}
          title="More actions"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => actions.onOpen(c)}>
          <Eye className="h-4 w-4" /> View details
        </DropdownMenuItem>
        {canAssign ? (
          <DropdownMenuItem onSelect={() => actions.onAssign(c)}>
            <UserPlus className="h-4 w-4" /> {assignActionLabel(c)}
          </DropdownMenuItem>
        ) : null}
        {targets.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs text-muted-foreground">
              Change status
            </DropdownMenuLabel>
            {targets.map((t) => (
              <DropdownMenuItem key={t} onSelect={() => actions.onStatus(c, t)}>
                <ArrowRightLeft className="h-4 w-4" /> {TARGET_LABEL[t]}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One complaint as a table row. The columns are the fields of the New complaint form
 * (student + room / bed, title + description, category, priority, status, assigned warden,
 * raised at, SLA due) plus the complaint number.
 */
function ComplaintTableRow({
  c,
  actions,
  permissions,
}: {
  c: ComplaintListRow;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
}) {
  const place = complaintLocation(permissions, c);
  // A hidden anonymous location hides the bed too.
  const bed = place.room ? c.bed_code : null;
  const where = [place.room ? `Room ${place.room}` : null, bed ? `Bed ${bed}` : null]
    .filter(Boolean)
    .join(" · ");
  const assignee = c.assigned_to ? (actions.assigneeName(c.assigned_to) ?? "Assigned") : null;
  const who = c.is_anonymous ? "Anonymous student" : (c.student_full_name ?? "—");
  const whoWhere = where ? `${who} · ${where}` : who;
  // The lg+ classes below follow the column plan in ComplaintsTable (tiers at 56rem / 76rem of
  // the table's own width); every lg+-only addition is `hidden` below lg.
  return (
    <TableRow className="cursor-pointer" onClick={() => actions.onOpen(c)}>
      <TableCell>
        <ComplaintNumberPill number={c.complaint_number} />
        <span className="mt-1 hidden lg:block">
          <ComplaintCategoryChip name={c.category_name} />
        </span>
      </TableCell>
      <TableCell className="max-w-[200px] lg:@max-[76rem]:hidden">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{who}</span>
        </span>
        {where ? (
          <span className="block truncate pl-5 text-xs text-muted-foreground">{where}</span>
        ) : null}
      </TableCell>
      <TableCell className="max-w-[260px]">
        <span className="block truncate font-medium text-foreground" title={c.title}>
          {c.title}
        </span>
        {c.description ? (
          <span
            className="block truncate text-xs text-muted-foreground lg:@max-[76rem]:hidden"
            title={c.description}
          >
            {c.description}
          </span>
        ) : null}
        <span
          className="hidden min-w-0 items-center gap-1 text-xs text-muted-foreground lg:@max-[76rem]:flex"
          title={whoWhere}
        >
          <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">{whoWhere}</span>
        </span>
      </TableCell>
      <TableCell className="lg:hidden">
        <ComplaintCategoryChip name={c.category_name} />
      </TableCell>
      <TableCell className="lg:@max-[56rem]:hidden">
        <ComplaintPriorityPill priority={c.priority} />
      </TableCell>
      <TableCell>
        <ComplaintStatusPill status={c.status} />
        <span className="mt-1 hidden lg:@max-[56rem]:block">
          <ComplaintPriorityPill priority={c.priority} />
        </span>
        <span className="mt-1 hidden truncate text-xs lg:block">
          {assignee ? (
            <span className="text-foreground">{assignee}</span>
          ) : (
            <span className="text-muted-foreground">Unassigned</span>
          )}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-sm lg:hidden">
        {assignee ? (
          <span className="text-foreground">{assignee}</span>
        ) : (
          <span className="text-muted-foreground">Unassigned</span>
        )}
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs text-muted-foreground lg:whitespace-normal lg:@max-[56rem]:hidden">
        {formatRaised(c.created_at)}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <span className="block text-xs text-muted-foreground lg:truncate">
          {formatRaised(c.sla_due_at)}
        </span>
        <span className="mt-1 flex lg:block">
          <ComplaintSlaPill complaint={c} />
        </span>
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-end gap-1.5">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8 rounded-lg lg:@max-[76rem]:hidden"
            onClick={() => actions.onOpen(c)}
            aria-label={`View ${c.complaint_number}`}
            title="View details"
          >
            <Eye className="h-4 w-4" />
          </Button>
          {canAssignComplaintWarden(permissions, c) ? (
            <Button
              variant="outline"
              size="icon"
              className="h-8 w-8 rounded-lg lg:@max-[76rem]:hidden"
              onClick={() => actions.onAssign(c)}
              aria-label={`${assignActionLabel(c)} for ${c.complaint_number}`}
              title={assignActionLabel(c)}
            >
              <UserPlus className="h-4 w-4" />
            </Button>
          ) : null}
          <ComplaintActionsMenu c={c} actions={actions} permissions={permissions} />
        </div>
      </TableCell>
    </TableRow>
  );
}

/**
 * One complaint as a phone card (the table stays from md up): number, priority,
 * title, student / room, category, status and SLA, raised time and assignee.
 * Tapping the card opens the details dialog; the menu has the same actions as a
 * table row.
 */
function ComplaintMobileCard({
  c,
  actions,
  permissions,
}: {
  c: ComplaintListRow;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
}) {
  const assignee = c.assigned_to ? (actions.assigneeName(c.assigned_to) ?? "Assigned") : null;
  return (
    <li
      className={cn(
        "rounded-2xl border border-l-4 border-border/80 bg-card shadow-card-ambient",
        SLA_TONE[complaintSla(c).tone].accent,
      )}
    >
      <button
        type="button"
        onClick={() => actions.onOpen(c)}
        className="w-full space-y-2 rounded-t-2xl p-3.5 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-center justify-between gap-2">
          <ComplaintNumberPill number={c.complaint_number} />
          <ComplaintPriorityPill priority={c.priority} />
        </span>
        <span className="line-clamp-2 block text-sm font-semibold text-foreground">{c.title}</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{studentLine(c, permissions)}</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <ComplaintStatusPill status={c.status} />
          <ComplaintSlaPill complaint={c} />
          <ComplaintCategoryChip name={c.category_name} />
        </span>
        <span className="sr-only">Open details</span>
      </button>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 py-1 pl-3.5 pr-1.5">
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {formatRaised(c.created_at)} · {assignee ?? "Unassigned"}
        </span>
        <ComplaintActionsMenu
          c={c}
          actions={actions}
          permissions={permissions}
          triggerClassName="h-10 w-10 border-transparent"
        />
      </div>
    </li>
  );
}

/**
 * One complaint as a compact phone list row (`mobileFirst`): number and SLA state, title,
 * student / room, then status + priority pills (icon + text) and the category. The whole
 * row opens the details sheet, which carries the status actions.
 */
function ComplaintCompactRow({
  c,
  actions,
  permissions,
}: {
  c: ComplaintListRow;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
}) {
  const CategoryIcon = categoryIcon(c.category_name);
  return (
    <li>
      <button
        type="button"
        onClick={() => actions.onOpen(c)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-center justify-between gap-2">
            <span className="shrink-0 font-mono text-xs font-semibold text-muted-foreground">
              {c.complaint_number}
            </span>
            <ComplaintSlaText complaint={c} className="justify-end" />
          </span>
          <span className="block truncate text-sm font-semibold text-foreground">{c.title}</span>
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{studentLine(c, permissions)}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 pt-0.5">
            <span className="flex shrink-0 items-center gap-1.5">
              <ComplaintStatusPill status={c.status} />
              <ComplaintPriorityPill priority={c.priority} />
            </span>
            <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <CategoryIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{c.category_name ?? "Uncategorised"}</span>
            </span>
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Open details</span>
      </button>
    </li>
  );
}

/**
 * Phone pager (`mobileFirst`): 40px previous / next around "page / pages", optionally with
 * the "11–20 of 134" range. Shown in the card header and under the list, so changing page
 * never needs a scroll to the bottom.
 */
function ComplaintsPhonePager({
  page,
  total,
  onPageChange,
  isBusy,
  showRange = false,
  label,
}: {
  page: number;
  total: number;
  onPageChange: (page: number) => void;
  isBusy?: boolean;
  showRange?: boolean;
  label: string;
}) {
  const pages = Math.max(1, Math.ceil(total / COMPLAINT_PAGE));
  const from = total === 0 ? 0 : page * COMPLAINT_PAGE + 1;
  const to = Math.min(total, (page + 1) * COMPLAINT_PAGE);
  return (
    <nav
      aria-label={label}
      className={cn("flex items-center gap-1", showRange && "justify-between gap-3")}
    >
      {showRange ? (
        <span className="text-xs tabular-nums text-muted-foreground">
          {from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of{" "}
          {total.toLocaleString("en-IN")}
        </span>
      ) : null}
      <span className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-10 w-10 rounded-xl"
          disabled={page <= 0 || isBusy}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <span className="min-w-11 text-center text-xs font-medium tabular-nums text-muted-foreground">
          <span className="sr-only">Page </span>
          {page + 1}
          <span aria-hidden="true"> / </span>
          <span className="sr-only"> of </span>
          {pages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-10 w-10 rounded-xl"
          disabled={page + 1 >= pages || isBusy}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </span>
    </nav>
  );
}

function ComplaintsTable({
  filters,
  listQ,
  page,
  setPage,
  onBottomPageChange,
  sort,
  onSortChange,
  actions,
  permissions,
  mobileFirst = false,
}: {
  filters: ComplaintFilters;
  listQ: ReturnType<typeof usePropertyComplaintsPage>;
  page: number;
  setPage: (n: number) => void;
  /** Phone pager under the list (`mobileFirst`): pages and brings the card's top into view. */
  onBottomPageChange: (n: number) => void;
  sort: ComplaintSort;
  onSortChange: (s: ComplaintSort) => void;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
  /** Phones get compact list rows and a 40px pager instead of the cards + PaginationBar. */
  mobileFirst?: boolean;
}) {
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;

  const filtered =
    !!filters.q ||
    filters.status !== "ALL" ||
    filters.categoryId !== "ALL" ||
    filters.blockId !== "ALL" ||
    filters.urgentOnly ||
    !!filters.unresolvedOnly ||
    (!!filters.priority && filters.priority !== "ALL") ||
    !!filters.mineFor;

  if (listQ.isLoading) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading complaints">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    );
  }
  if (listQ.isError) {
    return (
      <div className="py-10 text-center" role="alert">
        <p className="text-sm text-muted-foreground">
          Couldn’t load complaints right now. Please try again.
        </p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => listQ.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
          <CircleAlert className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-medium text-foreground">
          {filtered ? "No complaints match" : "No complaints yet"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {filtered
            ? "Try another search or filter."
            : "Complaints raised by residents (or by you) show up here."}
        </p>
      </div>
    );
  }

  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir as SortDir,
    onSort: (key: ComplaintSortKey, dir: SortDir) => onSortChange({ key, dir }),
  };

  return (
    <>
      {mobileFirst ? (
        <ul
          className={cn(
            "divide-y divide-border/60 overflow-hidden rounded-xl border border-border/80 md:hidden",
            listQ.isFetching && "opacity-70",
          )}
        >
          {rows.map((c) => (
            <ComplaintCompactRow key={c.id} c={c} actions={actions} permissions={permissions} />
          ))}
        </ul>
      ) : (
        <ul className={cn("space-y-2.5 md:hidden", listQ.isFetching && "opacity-70")}>
          {rows.map((c) => (
            <ComplaintMobileCard key={c.id} c={c} actions={actions} permissions={permissions} />
          ))}
        </ul>
      )}
      {/* From lg: a fixed layout sized by the card (the wrapper is the container), so the
          table always fits and SLA due + actions stay on screen. Fixed columns add up to
          496px (<56rem), 712px (56-76rem) or 960px (76rem+); Title takes the rest. Category
          sits under the number, Assigned to under the status; under 56rem Priority moves
          under the status too and Raised drops (the Sort select in the header sorts by
          both); under 76rem Student moves under the title and View / Assign warden into the menu.
          Below lg the table is unchanged. */}
      <div
        className={cn(
          "hidden overflow-x-auto md:block lg:@container",
          listQ.isFetching && "opacity-70",
        )}
      >
        <Table className="lg:table-fixed">
          <TableHeader>
            {/* SortableHead takes no className, so its columns (5 Priority, 8 Raised, 9 SLA
                due) get their widths and narrow-card hiding from the row. */}
            <TableRow className="hover:bg-transparent lg:[&>th:nth-child(5)]:w-26 lg:[&>th:nth-child(8)]:w-28 lg:[&>th:nth-child(9)]:w-44 lg:@max-[56rem]:[&>th:nth-child(5)]:hidden lg:@max-[56rem]:[&>th:nth-child(8)]:hidden">
              <TableHead className="lg:w-30">Complaint</TableHead>
              <TableHead className="lg:w-44 lg:@max-[76rem]:hidden">Student</TableHead>
              <TableHead>Title</TableHead>
              <TableHead className="lg:hidden">Category</TableHead>
              <SortableHead label="Priority" sortKey="priority" {...sortProps} />
              <TableHead className="lg:w-36">Status</TableHead>
              <TableHead className="lg:hidden">Assigned to</TableHead>
              <SortableHead label="Raised" sortKey="raised" {...sortProps} />
              <SortableHead label="SLA due" sortKey="sla" {...sortProps} />
              <TableHead className="w-[1%] text-right lg:w-14 lg:@[76rem]:w-32">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((c) => (
              <ComplaintTableRow key={c.id} c={c} actions={actions} permissions={permissions} />
            ))}
          </TableBody>
        </Table>
      </div>
      {total > COMPLAINT_PAGE ? (
        <>
          {mobileFirst ? (
            <div className="mt-3 md:hidden">
              <ComplaintsPhonePager
                page={page}
                total={total}
                onPageChange={onBottomPageChange}
                isBusy={listQ.isFetching}
                showRange
                label="Complaint pages (bottom)"
              />
            </div>
          ) : null}
          <div
            className={cn("mt-auto border-t border-border/60 pt-2", mobileFirst && "max-md:hidden")}
          >
            <PaginationBar
              page={page}
              pageSize={COMPLAINT_PAGE}
              total={total}
              onPageChange={setPage}
            />
          </div>
        </>
      ) : null}
    </>
  );
}

function KanbanCard({
  c,
  actions,
  permissions,
}: {
  c: PropertyComplaint;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
}) {
  return (
    <li
      className={cn(
        "rounded-xl border border-l-4 border-border/80 bg-card shadow-sm",
        SLA_TONE[complaintSla(c).tone].accent,
      )}
    >
      <button
        type="button"
        onClick={() => actions.onOpen(c)}
        className="w-full space-y-2 rounded-t-xl p-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-2">
          <ComplaintNumberPill number={c.complaint_number} />
          <ComplaintPriorityPill priority={c.priority} />
        </div>
        <p className="line-clamp-2 text-sm font-semibold text-foreground">{c.title}</p>
        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
          <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{studentLine(c, permissions)}</span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <ComplaintCategoryChip name={c.category_name} />
          <ComplaintSlaPill complaint={c} />
        </div>
      </button>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-1.5">
        <span className="text-xs text-muted-foreground">{formatRaised(c.created_at)}</span>
        <ComplaintActionsMenu
          c={c}
          actions={actions}
          permissions={permissions}
          triggerClassName="h-7 w-7 border-transparent"
        />
      </div>
    </li>
  );
}

function KanbanColumn({
  filters,
  group,
  sort,
  actions,
  permissions,
}: {
  filters: ComplaintFilters;
  group: Exclude<StatusFilter, "ALL">;
  sort: ComplaintSort;
  actions: BoardActions;
  permissions: ComplaintsPermissions;
}) {
  const key = JSON.stringify([filters, sort]);
  const [state, setState] = useState({ key, limit: COMPLAINT_PAGE });
  const limit = state.key === key ? state.limit : COMPLAINT_PAGE;
  const colQ = useKanbanColumn(filters, group, sort, limit);
  const rows = colQ.data?.rows ?? [];
  const total = colQ.data?.total ?? 0;
  const label = STATUS_META[group]?.label ?? group;

  return (
    <section
      className="flex min-h-[200px] flex-col rounded-2xl border border-border/80 bg-muted/30 p-2.5"
      aria-label={`${label} complaints`}
    >
      <header className="mb-2 flex items-center justify-between gap-2 px-1">
        <ComplaintStatusPill status={group} />
        <span className="text-xs font-semibold text-muted-foreground tabular-nums">
          {colQ.isLoading ? "…" : total.toLocaleString("en-IN")}
        </span>
      </header>
      {colQ.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      ) : colQ.isError ? (
        <div className="py-6 text-center">
          <p className="text-xs text-muted-foreground">Couldn’t load this column.</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => colQ.refetch()}>
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className={cn("space-y-2", colQ.isFetching && "opacity-70")}>
          {rows.map((c) => (
            <KanbanCard key={c.id} c={c} actions={actions} permissions={permissions} />
          ))}
        </ul>
      )}
      {rows.length < total ? (
        <Button
          variant="ghost"
          size="sm"
          className="mt-2 w-full"
          disabled={colQ.isFetching}
          onClick={() => setState({ key, limit: limit + COMPLAINT_PAGE })}
        >
          Load more ({(total - rows.length).toLocaleString("en-IN")} left)
        </Button>
      ) : null}
    </section>
  );
}

/**
 * The main complaints card: title + count, the search / filter toolbar, and either the sortable
 * paged table (from the database) or the Kanban board (one column per status, Load more).
 */
export function ComplaintsBoardCard({
  filters,
  view,
  onViewChange,
  sort,
  onSortChange,
  toolbar,
  onClearUrgent,
  onClearUnresolved,
  actions,
  permissions,
  onFirstLoad,
  mobileFirst = false,
}: {
  filters: ComplaintFilters;
  view: ComplaintsView;
  onViewChange: (v: ComplaintsView) => void;
  sort: ComplaintSort;
  onSortChange: (s: ComplaintSort) => void;
  /** Search and filter controls, shown under the card title. */
  toolbar?: ReactNode;
  onClearUrgent: () => void;
  /** Clears the "not resolved yet" view a `?status=OPEN` / `?status=PENDING` link starts on. */
  onClearUnresolved: () => void;
  actions: BoardActions;
  /** What the signed-in staff member may do (UI only; every write is re-checked server-side). */
  permissions: ComplaintsPermissions;
  /**
   * Called once the main list (or, in Kanban, the total) has loaded or failed, so the page can
   * hold back its side panels' requests until then.
   */
  onFirstLoad?: () => void;
  /**
   * Phones only: compact list rows, a 40px pager in the header and under the list, and no sort
   * select (the workspace's filter sheet carries the sort). md+ is unchanged.
   */
  mobileFirst?: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const pageKey = JSON.stringify([filters, sort]);
  const [paging, setPaging] = useState({ key: pageKey, page: 0 });
  const page = paging.key === pageKey ? paging.page : 0;
  // Phones always get the card list: a Kanban picked on a wider screen (landscape, split view)
  // falls back to the list once the screen narrows, and comes back when it widens again.
  const isPhone = useIsMobile();
  const shownView: ComplaintsView = isPhone ? "list" : view;
  const listQ = usePropertyComplaintsPage(filters, sort, page, shownView === "list");
  // The total can shrink under the current page (a complaint resolved here or by someone else, a
  // realtime refresh): step back to the last page that still has rows instead of an empty page.
  const loadedTotal = listQ.isPlaceholderData ? undefined : listQ.data?.total;
  useEffect(() => {
    if (loadedTotal === undefined || page === 0 || page * COMPLAINT_PAGE < loadedTotal) return;
    setPaging({ key: pageKey, page: Math.max(0, Math.ceil(loadedTotal / COMPLAINT_PAGE) - 1) });
  }, [loadedTotal, page, pageKey]);
  const countQ = useComplaintCount(filters, shownView === "kanban");
  const total = shownView === "list" ? listQ.data?.total : countQ.data;
  const firstLoadDone =
    shownView === "list" ? listQ.isFetched || listQ.isError : countQ.isFetched || countQ.isError;
  useEffect(() => {
    if (firstLoadDone) onFirstLoad?.();
  }, [firstLoadDone, onFirstLoad]);
  const setPage = (n: number) => setPaging({ key: pageKey, page: n });
  const showPhonePager = mobileFirst && shownView === "list" && (total ?? 0) > COMPLAINT_PAGE;
  const groups = (filters.status === "ALL" ? STATUS_FILTERS.slice(1) : [filters.status]).filter(
    (g): g is Exclude<StatusFilter, "ALL"> => g !== "ALL",
  );
  const preset = SORT_PRESETS.find((p) => p.sort.key === sort.key && p.sort.dir === sort.dir);

  return (
    <Card
      ref={cardRef}
      className={cn(
        "flex flex-1 flex-col rounded-2xl border-border/80 shadow-card-ambient",
        // Clears the floating top bar when the bottom pager scrolls the card into view.
        mobileFirst && "max-md:scroll-mt-24",
      )}
    >
      {/* From lg the header measures itself (the card's inner width), like the table below. */}
      <CardHeader className="space-y-3 pb-3 max-sm:p-4 max-sm:pb-3 lg:@container">
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3",
            mobileFirst && "max-md:flex-nowrap",
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ModuleCardTitle
              icon={CircleAlert}
              title="All complaints"
              count={total ?? null}
              description="Click a complaint to see its details, messages and history"
            />
            {filters.urgentOnly ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-destructive">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                Open urgent &amp; high
                <button
                  type="button"
                  onClick={onClearUrgent}
                  className="relative grid h-5 w-5 place-items-center rounded-full hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:after:absolute max-md:after:-inset-2.5"
                  aria-label="Show all priorities"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ) : null}
            {filters.unresolvedOnly ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-info/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-info">
                <CircleDot className="h-3.5 w-3.5" aria-hidden="true" />
                Not resolved yet
                <button
                  type="button"
                  onClick={onClearUnresolved}
                  className="relative grid h-5 w-5 place-items-center rounded-full hover:bg-info/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:after:absolute max-md:after:-inset-2.5"
                  aria-label="Show resolved and closed complaints too"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {showPhonePager ? (
              <div className="md:hidden">
                <ComplaintsPhonePager
                  page={page}
                  total={total ?? 0}
                  onPageChange={setPage}
                  isBusy={listQ.isFetching}
                  label="Complaint pages"
                />
              </div>
            ) : null}
            {/* Sort presets: always in Kanban; in the list only on phones, whose cards have no
                sortable column headers (the md+ table sorts from its headers), and in a
                narrow lg+ card, whose table drops the Priority and Raised columns. With
                mobileFirst the phone sort lives in the workspace's filter sheet instead. */}
            <div
              className={cn(
                shownView === "list" && "md:hidden lg:@max-[56rem]:block",
                mobileFirst && "max-md:hidden",
              )}
            >
              <Select
                value={preset?.value ?? "raised-desc"}
                onValueChange={(v) => {
                  const next = SORT_PRESETS.find((p) => p.value === v);
                  if (next) onSortChange(next.sort);
                }}
              >
                <SelectTrigger
                  className="h-9 w-auto gap-1.5 rounded-xl text-sm max-md:h-10"
                  aria-label="Sort"
                >
                  <span className="text-muted-foreground">Sort:</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORT_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* Phones always get the card list, so the Table / Kanban switch starts at md. */}
            <div
              className="hidden shrink-0 gap-1 rounded-xl border border-border/80 bg-card p-1 md:flex"
              role="group"
              aria-label="Layout"
            >
              {(
                [
                  ["list", LayoutList, "Table"],
                  ["kanban", Columns3, "Kanban"],
                ] as const
              ).map(([v, Icon, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => onViewChange(v)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view === v
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {toolbar}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col max-sm:px-3 max-sm:pb-3">
        {shownView === "list" ? (
          <ComplaintsTable
            filters={filters}
            listQ={listQ}
            page={page}
            setPage={setPage}
            onBottomPageChange={(n) => {
              setPage(n);
              cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
            }}
            sort={sort}
            onSortChange={onSortChange}
            actions={actions}
            permissions={permissions}
            mobileFirst={mobileFirst}
          />
        ) : (
          <div className="grid auto-cols-[minmax(250px,1fr)] grid-flow-col gap-3 overflow-x-auto pb-1">
            {groups.map((g) => (
              <KanbanColumn
                key={g}
                filters={filters}
                group={g}
                sort={sort}
                actions={actions}
                permissions={permissions}
              />
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
