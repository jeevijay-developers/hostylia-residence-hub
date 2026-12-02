import { useEffect, useState, type ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  Eye,
  LayoutGrid,
  List,
  Megaphone,
  MoreHorizontal,
  MoreVertical,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";

import {
  AudienceCell,
  CategoryChip,
  CategoryIconTile,
  NoticeExpiry,
  NoticePriorityPill,
  NoticeStatusPill,
  NoticeWhen,
} from "@/components/hostel/notices/NoticeBadges";
import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";
import {
  AUDIENCE_LABEL,
  CATEGORY_META,
  type NoticeListFilters,
} from "@/components/hostel/notices/notice-meta";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useIsMobile } from "@/hooks/use-mobile";
import { NOTICE_CATEGORIES, isNoticeCategory, type NoticeCategory } from "@/lib/notice-defaults";
import { useNowTick } from "@/lib/notice-time";
import type { NoticeRowAccess } from "@/lib/notices-access";
import {
  DEFAULT_NOTICE_SORT,
  NOTICE_AUDIENCES,
  NOTICE_FILTERS,
  NOTICE_PAGE,
  canRestoreNotice,
  isNoticeAudience,
  noticePhase,
  useNoticeList,
  type NoticeAudience,
  type NoticeCounts,
  type NoticeFilter,
  type NoticePhase,
  type NoticeSort,
  type NoticeSortKey,
  type PropertyNotice,
} from "@/lib/property-notices";
import { cn } from "@/lib/utils";

const FILTER_LABEL: Record<NoticeFilter, string> = {
  ALL: "All",
  ACTIVE: "Active",
  SCHEDULED: "Scheduled",
  ARCHIVED: "Archived",
};
const FILTER_COUNT: Record<NoticeFilter, (c: NoticeCounts) => number> = {
  ALL: (c) => c.total,
  ACTIVE: (c) => c.active,
  SCHEDULED: (c) => c.scheduled,
  ARCHIVED: (c) => c.archived,
};

export interface NoticeActions {
  onEdit: (n: PropertyNotice) => void;
  onArchive: (n: PropertyNotice) => void;
  onRestore: (n: PropertyNotice) => void;
  onDelete: (n: PropertyNotice) => void;
  /** Read-only view, offered when `access` says the notice can't be edited. */
  onView?: (n: PropertyNotice) => void;
  /** What the signed-in user may do with this notice. Omitted = everything (Hostel Admin). */
  access?: (n: PropertyNotice) => NoticeRowAccess;
}

const FULL_ACCESS: NoticeRowAccess = {
  canEdit: true,
  canArchive: true,
  canRestore: true,
  canDelete: true,
};

/** Open a notice: its Edit dialog when it may be edited, otherwise the read-only view. */
function openNotice(actions: NoticeActions, n: PropertyNotice) {
  const access = actions.access?.(n) ?? FULL_ACCESS;
  if (access.canEdit || !actions.onView) actions.onEdit(n);
  else actions.onView(n);
}

/**
 * The Notices toolbar: search (title, message), phase chips with counts, category and audience filters and
 * the list/grid toggle. One row from xl up; on phones (always cards, so no toggle) it stacks as search, chips,
 * then filters.
 */
export function NoticesToolbar({
  value,
  onChange,
  counts,
}: {
  value: NoticeListFilters;
  onChange: (patch: Partial<NoticeListFilters>) => void;
  counts?: NoticeCounts;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 xl:flex-nowrap">
      <div className="relative order-1 min-w-0 flex-1 sm:order-none sm:min-w-[200px] sm:max-w-xs">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={value.search}
          onChange={(e) => onChange({ search: e.target.value })}
          placeholder="Search notices…"
          aria-label="Search notices by title or message"
          className="h-9 rounded-xl pl-9 text-sm"
        />
      </div>
      <div
        className="order-3 flex w-full min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none] sm:order-none sm:w-auto"
        role="radiogroup"
        aria-label="Filter notices by status"
      >
        {NOTICE_FILTERS.map((f) => {
          const on = value.filter === f;
          return (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange({ filter: f })}
              className={cn(
                "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                on
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {FILTER_LABEL[f]}
              {counts ? ` (${FILTER_COUNT[f](counts).toLocaleString("en-IN")})` : ""}
            </button>
          );
        })}
      </div>
      <div className="order-4 grid w-full grid-cols-2 gap-2 sm:order-none sm:ml-auto sm:flex sm:w-auto sm:shrink-0">
        <Select
          value={value.category}
          onValueChange={(v) =>
            onChange({ category: v === "ALL" || !isNoticeCategory(v) ? "ALL" : v })
          }
        >
          <SelectTrigger
            className="h-9 min-w-0 rounded-xl text-sm sm:w-[150px]"
            aria-label="Category"
          >
            <SelectValue placeholder="Category" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All categories</SelectItem>
            {NOTICE_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {CATEGORY_META[c].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={value.audience ?? "ANY"}
          onValueChange={(v) => onChange({ audience: isNoticeAudience(v) ? v : null })}
        >
          <SelectTrigger
            className="h-9 min-w-0 rounded-xl text-sm sm:w-[150px]"
            aria-label="Audience"
          >
            <SelectValue placeholder="Audience" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="ANY">All audiences</SelectItem>
            {NOTICE_AUDIENCES.map((a) => (
              <SelectItem key={a} value={a}>
                {AUDIENCE_LABEL[a]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div
        className="order-2 hidden shrink-0 rounded-xl border border-border p-0.5 sm:order-none md:flex"
        role="radiogroup"
        aria-label="Layout"
      >
        {(
          [
            { v: "list", icon: List, label: "Table view" },
            { v: "grid", icon: LayoutGrid, label: "Card view" },
          ] as const
        ).map(({ v, icon: Icon, label }) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value.view === v}
            aria-label={label}
            onClick={() => onChange({ view: v })}
            className={cn(
              "grid h-7 w-8 place-items-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value.view === v
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The property's notices for the toolbar's filters, 10 per page from the database: a sortable table
 * (the default) or cards. Phones always get the cards: a wide table would only scroll sideways there.
 * The table's columns are the New / Edit notice fields (title + message, category, priority,
 * audience + channels, publish time, expiry) plus the status.
 */
export function NoticesTableCard({
  propertyId,
  filters,
  actions,
  toolbar,
}: {
  propertyId: string;
  filters: NoticeListFilters;
  actions: NoticeActions;
  /** Search and filter controls, shown under the card title. */
  toolbar?: ReactNode;
}) {
  const { filter, category, audience, view } = filters;
  const q = useDebouncedValue(filters.search.trim(), 300);
  const [sort, setSort] = useState<NoticeSort>(DEFAULT_NOTICE_SORT);
  const pageKey = `${q}|${filter}|${category}|${audience}|${sort.key}|${sort.dir}`;
  const [paging, setPaging] = useState({ key: pageKey, page: 0 });
  // Any filter or sort change starts again at page 1 (derived, so no state update during render).
  const page = paging.key === pageKey ? paging.page : 0;
  const setPage = (n: number) => setPaging({ key: pageKey, page: n });
  const now = useNowTick(30_000);
  const isMobile = useIsMobile();

  const listQ = useNoticeList(propertyId, { q, filter, category, audience, page, sort });
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / NOTICE_PAGE));
  // Archive / Delete / Restore can shrink the list under the current page: move back to the last page
  // that still has notices once the fresh count is in (placeholder data still belongs to the old query).
  const lastPage = pages - 1;
  const pageOutOfRange = !!listQ.data && !listQ.isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (pageOutOfRange) setPaging({ key: pageKey, page: lastPage });
  }, [pageOutOfRange, pageKey, lastPage]);
  const shownPage = Math.min(page, lastPage);
  const filtered = !!q || filter !== "ALL" || category !== "ALL" || audience !== null;
  const sortProps = {
    activeKey: sort.key,
    dir: sort.dir,
    onSort: (key: NoticeSortKey, dir: SortDir) => setSort({ key, dir }),
  };

  return (
    <Card className="flex h-full min-w-0 flex-col rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="space-y-3 pb-3">
        <ModuleCardTitle
          icon={Megaphone}
          title="All notices"
          count={listQ.data ? total : null}
          description="Click a notice to edit it, or to view one that can no longer change"
        />
        {toolbar}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        {listQ.isLoading || pageOutOfRange ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading notices">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        ) : listQ.isError ? (
          <div className="py-10 text-center" role="alert">
            <p className="text-sm text-muted-foreground">
              Couldn’t load notices right now. Please try again.
            </p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => listQ.refetch()}>
              Try again
            </Button>
          </div>
        ) : total === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Megaphone className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              {filtered ? "No notices match" : "No notices yet"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {filtered
                ? "Try another search, status, category or audience."
                : "Create a notice to tell residents what's happening."}
            </p>
          </div>
        ) : view === "list" && !isMobile ? (
          <div className={cn("overflow-x-auto", listQ.isFetching && "opacity-70")}>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Notice</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Audience</TableHead>
                  <SortableHead label="Publishes" sortKey="publish" {...sortProps} />
                  <SortableHead label="Expires" sortKey="expires" {...sortProps} />
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[1%] text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((n) => {
                  const phase = noticePhase(n, now);
                  return (
                    <TableRow key={n.id}>
                      {/* w-full + max-w-0: this column takes the spare width and its text truncates
                          inside it, so the other columns never get pushed out of the card. */}
                      <TableCell className="w-full min-w-[220px] max-w-0">
                        <div className="flex items-center gap-3">
                          <CategoryIconTile category={n.category} />
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => openNotice(actions, n)}
                              className="block max-w-full truncate text-left font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline"
                              title={n.title}
                            >
                              {n.title}
                            </button>
                            <p className="truncate text-xs text-muted-foreground" title={n.body}>
                              {n.body}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <CategoryChip category={n.category} />
                      </TableCell>
                      <TableCell>
                        <NoticePriorityPill priority={n.priority} />
                      </TableCell>
                      <TableCell>
                        <AudienceCell notice={n} />
                      </TableCell>
                      <TableCell>
                        <NoticeWhen notice={n} phase={phase} showExpiry={false} />
                      </TableCell>
                      <TableCell>
                        <NoticeExpiry notice={n} />
                      </TableCell>
                      <TableCell>
                        <NoticeStatusPill notice={n} phase={phase} />
                      </TableCell>
                      <TableCell>
                        <NoticeRowActions notice={n} phase={phase} actions={actions} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div
            className={cn(
              "grid grid-cols-1 gap-3 md:grid-cols-2",
              listQ.isFetching && "opacity-70",
            )}
          >
            {rows.map((n) => {
              const phase = noticePhase(n, now);
              return (
                <article
                  key={n.id}
                  className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border/80 bg-card p-4"
                >
                  <div className="flex items-start gap-3">
                    <CategoryIconTile category={n.category} />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openNotice(actions, n)}
                        className="block max-w-full truncate text-left font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline"
                      >
                        {n.title}
                      </button>
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</p>
                    </div>
                    <NoticeRowMenu notice={n} phase={phase} actions={actions} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CategoryChip category={n.category} />
                    <NoticeStatusPill notice={n} phase={phase} />
                    <NoticePriorityPill priority={n.priority} />
                  </div>
                  {/* mt-auto: footers line up across a grid row. Phones stack audience over date; wider
                      cards keep the date on the right, also when it wraps under the audience. */}
                  <div className="mt-auto flex flex-col gap-1.5 border-t border-border/60 pt-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-3">
                    <AudienceCell notice={n} />
                    <NoticeWhen notice={n} phase={phase} className="sm:ml-auto sm:text-right" />
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {total > NOTICE_PAGE ? (
          <div className="mt-auto border-t border-border/60 pt-2">
            <PaginationBar
              page={shownPage}
              pageSize={NOTICE_PAGE}
              total={total}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Table-row actions: View, Edit (only while something can still change) and the rest in a menu. */
function NoticeRowActions({
  notice,
  phase,
  actions,
}: {
  notice: PropertyNotice;
  phase: NoticePhase;
  actions: NoticeActions;
}) {
  const access = actions.access?.(notice) ?? FULL_ACCESS;
  return (
    <div className="flex items-center justify-end gap-1.5">
      {actions.onView ? (
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8 rounded-lg"
          onClick={() => actions.onView?.(notice)}
          aria-label={`View ${notice.title}`}
          title="View notice"
        >
          <Eye className="h-4 w-4" />
        </Button>
      ) : null}
      {access.canEdit ? (
        <Button
          variant="outline"
          size="icon"
          className="h-8 w-8 rounded-lg"
          onClick={() => actions.onEdit(notice)}
          aria-label={`Edit ${notice.title}`}
          title="Edit notice"
        >
          <Pencil className="h-4 w-4" />
        </Button>
      ) : null}
      <NoticeRowMenu notice={notice} phase={phase} actions={actions} showOpen={false} />
    </div>
  );
}

function NoticeRowMenu({
  notice,
  phase,
  actions,
  showOpen = true,
}: {
  notice: PropertyNotice;
  phase: NoticePhase;
  actions: NoticeActions;
  /** Include Edit / View in the menu (cards); table rows show them as buttons instead. */
  showOpen?: boolean;
}) {
  const access = actions.access?.(notice) ?? FULL_ACCESS;
  const { onView } = actions;
  const canArchive = access.canArchive && phase !== "ARCHIVED";
  const canRestore = access.canRestore && canRestoreNotice(notice, phase);
  if (!showOpen && !canArchive && !canRestore && !access.canDelete) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={showOpen ? "ghost" : "outline"}
          size="icon"
          className={cn("h-8 w-8 shrink-0", showOpen ? "text-muted-foreground" : "rounded-lg")}
          aria-label={`More actions for ${notice.title}`}
          title="More actions"
        >
          {showOpen ? <MoreVertical className="h-4 w-4" /> : <MoreHorizontal className="h-4 w-4" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!showOpen ? null : access.canEdit || !onView ? (
          <DropdownMenuItem onClick={() => actions.onEdit(notice)}>
            <Pencil className="h-4 w-4" /> Edit
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onView(notice)}>
            <Eye className="h-4 w-4" /> View
          </DropdownMenuItem>
        )}
        {canArchive ? (
          <DropdownMenuItem onClick={() => actions.onArchive(notice)}>
            <Archive className="h-4 w-4" /> {phase === "SCHEDULED" ? "Archive (cancel)" : "Archive"}
          </DropdownMenuItem>
        ) : null}
        {canRestore ? (
          <DropdownMenuItem onClick={() => actions.onRestore(notice)}>
            <ArchiveRestore className="h-4 w-4" /> Restore
          </DropdownMenuItem>
        ) : null}
        {access.canDelete ? (
          <>
            {showOpen || canArchive || canRestore ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem
              onClick={() => actions.onDelete(notice)}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="h-4 w-4" /> Delete
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
