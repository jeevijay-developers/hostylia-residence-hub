import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  CheckCircle2,
  CirclePlus,
  Download,
  Loader2,
  MessageSquare,
  MessageSquareWarning,
  Plus,
  UserPlus,
  RotateCcw,
  Search,
  Siren,
  TriangleAlert,
  UserCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  ActivityTimelineCard,
  type TimelineItem,
} from "@/components/dashboard/ActivityTimelineCard";
import {
  AssignWardenDialog,
  ComplaintStatusDialog,
} from "@/components/hostel/complaints/ComplaintActionDialogs";
import {
  PRIORITY_META,
  STATUS_META,
  statusLabel,
  type StatusTarget,
} from "@/components/hostel/complaints/complaint-display";
import { ComplaintDetailsSheet } from "@/components/hostel/complaints/ComplaintDetailsSheet";
import { ComplaintFilterSheet } from "@/components/hostel/complaints/ComplaintFilterSheet";
import { ComplaintFormDialog } from "@/components/hostel/complaints/ComplaintFormDialog";
import {
  ComplaintInsightsCard,
  ComplaintQuickActionsCard,
  PriorityQueueCard,
} from "@/components/hostel/complaints/ComplaintInsightCards";
import {
  ComplaintsBoardCard,
  type BoardActions,
  type ComplaintsView,
} from "@/components/hostel/complaints/ComplaintsBoardCard";
import { useStagedComplaintsRefresh } from "@/components/hostel/complaints/use-staged-complaints-refresh";
import { ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import { FilterChoiceGroup, type FilterChoice } from "@/components/finance/FinanceFilterSheet";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useComplaintCategories } from "@/lib/complaint";
import {
  complaintLocation,
  type ComplaintsArea,
  type ComplaintsPermissions,
} from "@/lib/complaints-access";
import { downloadCsv } from "@/lib/csv-export";
import {
  DEFAULT_COMPLAINT_SORT,
  SORT_PRESETS,
  STATUS_FILTERS,
  complaintSla,
  complaintStatusFromSearch,
  fetchAllComplaints,
  useComplaintActivity,
  useComplaintById,
  useComplaintGroupCounts,
  useComplaintStats,
  usePriorityQueue,
  usePropertyBlocks,
  usePropertyWardens,
  type ComplaintEventKind,
  type ComplaintFilters,
  type ComplaintSort,
  type PropertyComplaint,
  type StatusFilter,
} from "@/lib/property-complaints";
import { useResolvedRole } from "@/lib/user-role";
import { cn, getErrorMessage } from "@/lib/utils";
import { complaintPriorityEnum, type ComplaintPriority } from "@/schemas/complaint";

const EVENT: Record<ComplaintEventKind, { icon: LucideIcon; label: string }> = {
  CREATED: { icon: CirclePlus, label: "New complaint" },
  ASSIGNED: { icon: UserCheck, label: "Assigned" },
  RESOLVED: { icon: CheckCircle2, label: "Resolved" },
  REOPENED: { icon: RotateCcw, label: "Reopened" },
  COMMENT: { icon: MessageSquare, label: "New message" },
};

const CHIP_DOT: Record<Exclude<StatusFilter, "ALL">, string> = {
  OPEN: "bg-info",
  ASSIGNED: "bg-chart-cat-2",
  IN_PROGRESS: "bg-chart-cat-1",
  RESOLVED: "bg-success",
  CLOSED: "bg-muted-foreground/60",
  CANCELLED: "bg-chart-cat-3",
};

/**
 * When the md+ toolbar (search, 7 status chips, 1-4 selects) switches from two rows to one row.
 * The container is the toolbar itself from lg (the card's inner width), so the threshold is the
 * row's real width: search min 128px + chips ~780px + the selects at their default labels
 * (Category ~112, Block 96, Priority ~100, Everyone's ~122) + 8px gaps, plus ~40-60px slack:
 * 1 select ~1036px -> 68rem, 2 ~1143px -> 75rem, 3 ~1273px -> 82rem, 4 ~1377px -> 90rem.
 * Below lg the nearest container is the page column (under 61rem there), so none of these
 * ever match and tablets keep the two-row layout exactly as before. Literal strings so
 * Tailwind generates them.
 */
const TOOLBAR_ONE_ROW: Record<1 | 2 | 3 | 4, { row: string; search: string; chips: string }> = {
  1: {
    row: "@[68rem]:flex-nowrap",
    search: "@[68rem]:w-auto @[68rem]:min-w-32 @[68rem]:max-w-56 @[68rem]:flex-1",
    chips: "@[68rem]:order-none @[68rem]:w-auto @[68rem]:min-w-0",
  },
  2: {
    row: "@[75rem]:flex-nowrap",
    search: "@[75rem]:w-auto @[75rem]:min-w-32 @[75rem]:max-w-56 @[75rem]:flex-1",
    chips: "@[75rem]:order-none @[75rem]:w-auto @[75rem]:min-w-0",
  },
  3: {
    row: "@[82rem]:flex-nowrap",
    search: "@[82rem]:w-auto @[82rem]:min-w-32 @[82rem]:max-w-56 @[82rem]:flex-1",
    chips: "@[82rem]:order-none @[82rem]:w-auto @[82rem]:min-w-0",
  },
  4: {
    row: "@[90rem]:flex-nowrap",
    search: "@[90rem]:w-auto @[90rem]:min-w-32 @[90rem]:max-w-56 @[90rem]:flex-1",
    chips: "@[90rem]:order-none @[90rem]:w-auto @[90rem]:min-w-0",
  },
};

// Urgent first, like the priority queue.
const PRIORITY_OPTIONS = [...complaintPriorityEnum.options].reverse();
const isPriority = (v: string): v is ComplaintPriority =>
  (complaintPriorityEnum.options as readonly string[]).includes(v);

/** The phone filter sheet's "Show" group: the urgent / not-resolved quick views as one choice. */
type ScopeChoice = "ALL" | "UNRESOLVED" | "URGENT";
const SCOPE_OPTIONS: FilterChoice<ScopeChoice>[] = [
  { value: "ALL", label: "Everything" },
  { value: "UNRESOLVED", label: "Not resolved yet" },
  { value: "URGENT", label: "Open urgent & high" },
];

const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Only "New complaint": a raised complaint is never edited (CMP1). */
type FormState = { mode: "new" } | null;

export interface ComplaintsWorkspaceProps {
  tenantId: string;
  propertyId: string;
  propertySlug: string;
  /** App section it's rendered in: decides where student links go and which write path is used. */
  area: ComplaintsArea;
  /** What the signed-in staff member may do here (UI only; every write is re-checked server-side). */
  permissions: ComplaintsPermissions;
  /**
   * A `?status=` deep link: a status chip (ASSIGNED, RESOLVED, ...) or OPEN / PENDING for every
   * complaint not resolved yet (the dashboard's "Open complaints" / Daily Brief's "Pending").
   */
  initialStatus?: string;
  /** A `?complaintId=` deep link (notifications): opens that complaint's details once loaded. */
  initialComplaintId?: string;
  /** Shows the "Complaints" page header (sidebar pages); the property tab has its hero instead. */
  showTitle?: boolean;
  /** Rendered with the header actions, e.g. the Warden's property name. */
  headerExtra?: ReactNode;
  /**
   * Optional compact KPI block for phones (Warden and Accountant). When set it replaces the four
   * KPI tiles below md; from md the tiles render exactly as before.
   */
  phoneKpis?: ReactNode;
  /**
   * Phone layout opt-in (the Warden): Export on the right of its row, search + one Filter button
   * whose bottom sheet holds every sort and filter, compact list rows and a pager in the card
   * header. md+ and every other caller are unchanged.
   */
  mobileFirst?: boolean;
}

/**
 * The complaints workspace for one property: complaint KPIs, quick actions (new complaint, assign
 * warden, CSV export), search + status / category / block filters, the complaints list or Kanban
 * board, status insights, the open urgent / high priority queue and recent complaint activity.
 * Shared by the property Complaints tab, /admin/complaints, /warden/complaints and
 * /accountant/complaints.
 */
export function ComplaintsWorkspace({
  tenantId,
  propertyId,
  propertySlug,
  area,
  permissions,
  initialStatus,
  initialComplaintId,
  showTitle = false,
  headerExtra,
  phoneKpis,
  mobileFirst = false,
}: ComplaintsWorkspaceProps) {
  const qc = useQueryClient();
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const isWarden = area === "warden";
  // Warden or Accountant: staff working the property's complaints, not managing them.
  const isStaff = area !== "admin";
  const fromLink = useMemo(() => complaintStatusFromSearch(initialStatus), [initialStatus]);

  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), 300);
  const [status, setStatus] = useState<StatusFilter>(fromLink.status);
  const [unresolvedOnly, setUnresolvedOnly] = useState(fromLink.unresolvedOnly);
  const [categoryId, setCategoryId] = useState("ALL");
  const [blockId, setBlockId] = useState("ALL");
  const [priority, setPriority] = useState<ComplaintPriority | "ALL">("ALL");
  const [mineOnly, setMineOnly] = useState(false);
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [sort, setSort] = useState<ComplaintSort>(DEFAULT_COMPLAINT_SORT);
  const [view, setView] = useState<ComplaintsView>("list");

  const [form, setForm] = useState<FormState>(null);
  const [details, setDetails] = useState<PropertyComplaint | null>(null);
  const [statusChange, setStatusChange] = useState<{
    complaint: PropertyComplaint;
    target: StatusTarget;
  } | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Realtime changes and saves refresh the list first, then the side cards (one at a time).
  const refreshStaged = useStagedComplaintsRefresh(propertyId);
  const statsQ = useComplaintStats(propertyId);
  // Side cards hold their requests (several v_complaints_feed reads) until the KPI numbers and
  // the main list have loaded, then go one after another: priority queue, then activity. Fired
  // together with the list they ran past the database's statement timeout.
  const [listLoaded, setListLoaded] = useState(false);
  const markListLoaded = useCallback(() => setListLoaded(true), []);
  const sideReady = (statsQ.isFetched || statsQ.isError) && listLoaded;
  const queueQ = usePriorityQueue(propertyId, sideReady);
  const activityQ = useComplaintActivity(
    propertyId,
    sideReady && (queueQ.isFetched || queueQ.isError),
  );
  const categoriesQ = useComplaintCategories(propertyId);
  const blocksQ = usePropertyBlocks(propertyId);
  // Staff names for labels and the Assign list (fn_property_staff_directory; every staff role of the
  // property may read it). Before that RPC is deployed only an Admin gets names (listStaff).
  const wardensQ = usePropertyWardens(tenantId, propertyId, {
    canListStaff: permissions.canAssign,
  });
  const stats = statsQ.data;
  const wardenNames = wardensQ.data?.names;

  const nameOf = (id: string | null) =>
    !id ? null : id === userId ? "You" : (wardenNames?.get(id) ?? null);

  // Open the complaint a notification pointed at, once.
  const linkedQ = useComplaintById(propertyId, initialComplaintId);
  const openedLink = useRef(false);
  useEffect(() => {
    if (!initialComplaintId || openedLink.current || !linkedQ.isFetched) return;
    openedLink.current = true;
    if (linkedQ.data) setDetails(linkedQ.data);
    else toast.info("That complaint isn't available here. It may have been removed.");
  }, [initialComplaintId, linkedQ.isFetched, linkedQ.data]);

  const filters: ComplaintFilters = useMemo(
    () => ({
      propertyId,
      status,
      categoryId,
      blockId,
      q,
      urgentOnly,
      unresolvedOnly,
      priority,
      mineFor: mineOnly ? userId : null,
    }),
    [
      propertyId,
      status,
      categoryId,
      blockId,
      q,
      urgentOnly,
      unresolvedOnly,
      priority,
      mineOnly,
      userId,
    ],
  );
  // Chip numbers follow the search / category / block / urgent filters, like the list beside them.
  const chipCountsQ = useComplaintGroupCounts(filters);

  const refresh = () => {
    void refreshStaged();
    qc.invalidateQueries({ queryKey: ["complaints"] });
    qc.invalidateQueries({ queryKey: ["complaints-paged"] });
  };

  // Messages posted in the details dialog show up in "Recent complaint activity", which neither
  // the comment thread nor the complaints realtime channel refreshes — so refetch it on close.
  const closeDetails = () => {
    qc.invalidateQueries({ queryKey: ["property-complaints", propertyId, "activity"] });
    setDetails(null);
  };

  const actions: BoardActions = {
    onOpen: (c) => setDetails(c),
    onAssign: (c) => {
      if (permissions.canAssign) setStatusChange({ complaint: c, target: "ASSIGNED" });
    },
    onStatus: (c, target) => setStatusChange({ complaint: c, target }),
    assigneeName: nameOf,
  };

  const timeline = useMemo<TimelineItem[]>(
    () =>
      (activityQ.data ?? []).map((e) => {
        const assignee = !e.assignee
          ? null
          : e.assignee === userId
            ? "you"
            : (wardenNames?.get(e.assignee) ?? null);
        const sub =
          e.kind === "CREATED"
            ? `${e.who ?? "Anonymous student"} reported “${clip(e.title, 60)}”`
            : e.kind === "ASSIGNED"
              ? `Assigned to ${assignee ?? "a staff member"}`
              : e.kind === "RESOLVED"
                ? e.detail
                  ? clip(e.detail)
                  : `Marked as resolved — “${clip(e.title, 60)}”`
                : e.kind === "REOPENED"
                  ? `“${clip(e.title, 60)}” is open again`
                  : `${e.who ?? "Someone"}: ${clip(e.detail ?? "")}`;
        return {
          key: e.key,
          at: e.at,
          icon: EVENT[e.kind].icon,
          text: (
            <span className="block min-w-0">
              <span className="block truncate font-medium">{EVENT[e.kind].label}</span>
              {/* The complaint number never truncates; the detail gives way first. */}
              <span className="flex min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                <span className="shrink-0 whitespace-nowrap font-mono font-semibold text-foreground">
                  {e.number}
                </span>
                <span className="truncate">· {sub}</span>
              </span>
            </span>
          ),
        };
      }),
    [activityQ.data, wardenNames, userId],
  );

  const exportCsv = async () => {
    setExporting(true);
    try {
      const rows = await fetchAllComplaints(filters, sort);
      if (rows.length === 0) {
        toast.info("No complaints match the current filters.");
        return;
      }
      const at = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN") : "");
      downloadCsv(
        `complaints-${propertySlug}-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          "Complaint #",
          "Title",
          "Description",
          "Student",
          "Admission #",
          "Room",
          "Block",
          "Category",
          "Priority",
          "Status",
          "Assigned warden",
          "Raised at",
          "SLA due",
          "SLA state",
          "Resolved at",
          "Resolution summary",
        ],
        rows.map((c) => {
          const place = complaintLocation(permissions, c);
          return [
            c.complaint_number,
            c.title,
            c.description,
            c.is_anonymous ? "Anonymous" : (c.student_full_name ?? ""),
            c.is_anonymous ? "" : (c.student_admission_number ?? ""),
            place.room ?? "",
            place.block ?? "",
            c.category_name ?? "",
            c.priority,
            statusLabel(c.status),
            c.assigned_to ? (nameOf(c.assigned_to) ?? "Assigned") : "",
            at(c.created_at),
            at(c.sla_due_at),
            complaintSla(c).label,
            at(c.resolved_at),
            c.resolution_summary ?? "",
          ];
        }),
      );
      toast.success(`Exported ${rows.length.toLocaleString("en-IN")} complaints`);
    } catch (e) {
      toast.error(getErrorMessage(e, "We couldn't export complaints."));
    } finally {
      setExporting(false);
    }
  };

  const blocks = blocksQ.data ?? [];
  // A failed count shows "—" with Try again, never a made-up 0.
  const kpiState = {
    isLoading: statsQ.isLoading,
    isError: statsQ.isError,
    onRetry: () => statsQ.refetch(),
  };
  const count = (n: number | undefined) => (n ?? 0).toLocaleString("en-IN");

  const searchField = (className: string) => (
    <div className={cn("relative", className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search complaints…"
        aria-label="Search complaints by number, title, student or room"
        className="h-9 rounded-xl pl-9 text-sm max-md:h-10"
      />
    </div>
  );

  // Phone filter sheet (mobileFirst): every sort and filter in one place, same state as the
  // md+ selects and chips.
  const scope: ScopeChoice = urgentOnly ? "URGENT" : unresolvedOnly ? "UNRESOLVED" : "ALL";
  const sortPreset =
    SORT_PRESETS.find((p) => p.sort.key === sort.key && p.sort.dir === sort.dir)?.value ??
    "raised-desc";
  const isDefaultSort =
    sort.key === DEFAULT_COMPLAINT_SORT.key && sort.dir === DEFAULT_COMPLAINT_SORT.dir;
  const activeFilterCount = [
    !isDefaultSort,
    status !== "ALL",
    scope !== "ALL",
    categoryId !== "ALL",
    blockId !== "ALL",
    isStaff && priority !== "ALL",
    isWarden && mineOnly,
  ].filter(Boolean).length;
  const clearAllFilters = () => {
    setSort(DEFAULT_COMPLAINT_SORT);
    setStatus("ALL");
    setUrgentOnly(false);
    setUnresolvedOnly(false);
    setCategoryId("ALL");
    setBlockId("ALL");
    setPriority("ALL");
    setMineOnly(false);
  };
  const phoneToolbar = mobileFirst ? (
    <div className="flex items-center gap-2 md:hidden">
      {searchField("min-w-0 flex-1")}
      <ComplaintFilterSheet
        className="md:hidden"
        activeCount={activeFilterCount}
        onClearAll={clearAllFilters}
        resultCount={chipCountsQ.data?.[status]}
      >
        <FilterChoiceGroup
          label="Sort by"
          value={sortPreset}
          options={SORT_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
          onChange={(v) => {
            const next = SORT_PRESETS.find((p) => p.value === v);
            if (next) setSort(next.sort);
          }}
        />
        <FilterChoiceGroup<StatusFilter>
          label="Status"
          value={status}
          options={STATUS_FILTERS.map((s) => ({
            value: s,
            label: s === "ALL" ? "All" : (STATUS_META[s]?.label ?? s),
            count: chipCountsQ.data?.[s],
          }))}
          onChange={setStatus}
        />
        <FilterChoiceGroup<ScopeChoice>
          label="Show"
          value={scope}
          options={SCOPE_OPTIONS}
          onChange={(v) => {
            setUrgentOnly(v === "URGENT");
            setUnresolvedOnly(v === "UNRESOLVED");
          }}
        />
        {isStaff ? (
          <FilterChoiceGroup<ComplaintPriority | "ALL">
            label="Priority"
            value={priority}
            options={[
              { value: "ALL", label: "All priorities" },
              ...PRIORITY_OPTIONS.map((p) => ({ value: p, label: PRIORITY_META[p]?.label ?? p })),
            ]}
            onChange={setPriority}
          />
        ) : null}
        <FilterChoiceGroup
          label="Category"
          value={categoryId}
          options={[
            { value: "ALL", label: "All categories" },
            ...(categoriesQ.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
          onChange={setCategoryId}
          hint={categoriesQ.isError ? "Couldn't load categories." : undefined}
        />
        {blocks.length > 0 ? (
          <FilterChoiceGroup
            label="Block"
            value={blockId}
            options={[
              { value: "ALL", label: "All blocks" },
              ...blocks.map((b) => ({ value: b.id, label: b.name })),
              { value: "none", label: "No block" },
            ]}
            onChange={setBlockId}
          />
        ) : null}
        {isWarden ? (
          <FilterChoiceGroup<"ALL" | "MINE">
            label="Assigned to"
            value={mineOnly ? "MINE" : "ALL"}
            options={[
              { value: "ALL", label: "Everyone's" },
              { value: "MINE", label: "Mine & unassigned" },
            ]}
            onChange={(v) => setMineOnly(v === "MINE")}
          />
        ) : null}
      </ComplaintFilterSheet>
    </div>
  ) : null;

  const hasHeaderActions =
    !!headerExtra || permissions.canAssign || permissions.canExport || permissions.canCreate;

  // Search and filters, shown inside the complaints card header.
  const selectCount = (1 +
    (blocks.length > 0 ? 1 : 0) +
    (isStaff ? 1 : 0) +
    (isStaff && isWarden ? 1 : 0)) as 1 | 2 | 3 | 4;
  const oneRow = TOOLBAR_ONE_ROW[selectCount];
  const toolbar = (
    <>
      {phoneToolbar}
      {/* From lg the toolbar measures itself (the card's inner width), not the page column, so
          the one-row layout only kicks in when it really fits. In one row the chips may still
          shrink and wrap inside their box and the selects never shrink, so the row can't spill
          past the card. */}
      <div className={cn("lg:@container", mobileFirst && "max-md:hidden")}>
        <div className={cn("flex flex-wrap items-center gap-2", oneRow.row)}>
          {searchField(cn("w-full @[30rem]:w-60", oneRow.search))}
          <div
            className={cn(
              "order-last flex w-full flex-wrap gap-1 rounded-xl border border-border/80 bg-card p-1 max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden",
              oneRow.chips,
            )}
            role="radiogroup"
            aria-label="Filter complaints by status"
          >
            {STATUS_FILTERS.map((s) => {
              const on = status === s;
              const n = chipCountsQ.data?.[s];
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setStatus(s)}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-10 max-md:px-3 max-md:focus-visible:ring-inset",
                    on
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {s !== "ALL" ? (
                    <span className={cn("h-2 w-2 rounded-full", CHIP_DOT[s])} aria-hidden="true" />
                  ) : null}
                  {s === "ALL" ? "All" : (STATUS_META[s]?.label ?? s)}
                  {n !== undefined ? (
                    <span className="tabular-nums opacity-70">{n.toLocaleString("en-IN")}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <Select value={categoryId} onValueChange={setCategoryId}>
            <SelectTrigger
              className="h-9 w-auto min-w-24 max-md:h-10 max-w-40 gap-2 rounded-xl text-sm lg:shrink-0"
              aria-label="Category"
            >
              {/* Short label for "All", like the mockup; otherwise the chosen item's text. */}
              <SelectValue>{categoryId === "ALL" ? "Category" : undefined}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All categories</SelectItem>
              {(categoriesQ.data ?? []).map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {blocks.length > 0 ? (
            <Select value={blockId} onValueChange={setBlockId}>
              <SelectTrigger
                className="h-9 w-auto min-w-24 max-md:h-10 max-w-36 gap-2 rounded-xl text-sm lg:shrink-0"
                aria-label="Block"
              >
                <SelectValue>{blockId === "ALL" ? "Block" : undefined}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All blocks</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
                <SelectItem value="none">No block</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
          {isStaff ? (
            <>
              {/* The Warden's former complaints page filtered by priority and showed their own
                    queue (unassigned + assigned to them); both stay available here. Complaints are
                    only ever assigned to Wardens, so an Accountant gets the priority filter only. */}
              <Select
                value={priority}
                onValueChange={(v) => setPriority(isPriority(v) ? v : "ALL")}
              >
                <SelectTrigger
                  className="h-9 w-auto min-w-24 max-md:h-10 max-w-36 gap-2 rounded-xl text-sm lg:shrink-0"
                  aria-label="Priority"
                >
                  <SelectValue>{priority === "ALL" ? "Priority" : undefined}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All priorities</SelectItem>
                  {PRIORITY_OPTIONS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PRIORITY_META[p]?.label ?? p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isWarden ? (
                <Select
                  value={mineOnly ? "MINE" : "ALL"}
                  onValueChange={(v) => setMineOnly(v === "MINE")}
                >
                  <SelectTrigger
                    className="h-9 w-auto min-w-24 max-md:h-10 max-w-48 gap-2 rounded-xl text-sm lg:shrink-0"
                    aria-label="Assignee"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">Everyone's</SelectItem>
                    <SelectItem value="MINE">Mine &amp; unassigned</SelectItem>
                  </SelectContent>
                </Select>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </>
  );

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {showTitle ? (
        <ModulePageHeader
          icon={MessageSquareWarning}
          title="Complaints"
          description={
            isStaff
              ? "Track, work on and resolve residents' complaints"
              : "Track, assign and resolve residents' complaints"
          }
          actions={
            !hasHeaderActions ? undefined : (
              // mobileFirst phones: the actions sit on the right of their row (md+ unchanged:
              // `contents` keeps them as direct items of the header's own actions row).
              <div
                className={cn(
                  "contents",
                  mobileFirst &&
                    "max-md:ml-auto max-md:flex max-md:flex-wrap max-md:items-center max-md:justify-end max-md:gap-2",
                )}
              >
                {headerExtra}
                {permissions.canAssign ? (
                  <Button
                    variant="outline"
                    className="h-10 gap-2 rounded-xl"
                    onClick={() => setAssignOpen(true)}
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" /> Assign warden
                  </Button>
                ) : null}
                {permissions.canExport ? (
                  <Button
                    variant="outline"
                    className="h-10 gap-2 rounded-xl"
                    onClick={exportCsv}
                    disabled={exporting}
                    title="Download the complaints matching the current filters as CSV"
                  >
                    {exporting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    Export
                  </Button>
                ) : null}
                {permissions.canCreate ? (
                  <Button
                    className="h-10 gap-2 rounded-xl px-4 font-semibold"
                    onClick={() => setForm({ mode: "new" })}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" /> New complaint
                  </Button>
                ) : null}
              </div>
            )
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Sized by this column, not the viewport: from 2xl the side column takes 400px of it. */}
        <div className="@container flex min-w-0 flex-col gap-4">
          {phoneKpis ? <div className="md:hidden">{phoneKpis}</div> : null}
          <div
            className={cn(
              "grid grid-cols-1 gap-3 @[30rem]:grid-cols-2 @[30rem]:gap-4 @[56rem]:grid-cols-4",
              phoneKpis && "max-md:hidden",
            )}
          >
            <FinanceKpiTile
              {...kpiState}
              icon={TriangleAlert}
              label="Open complaints"
              value={count(stats?.unresolved)}
              caption="Not resolved yet"
            />
            <FinanceKpiTile
              {...kpiState}
              icon={Wrench}
              label="In progress"
              value={count(stats?.inProgress)}
              caption="Being worked on"
            />
            <FinanceKpiTile
              {...kpiState}
              icon={CheckCircle2}
              label="Resolved this week"
              value={count(stats?.resolvedThisWeek)}
              caption="Since Monday"
            />
            <FinanceKpiTile
              {...kpiState}
              icon={Siren}
              label="SLA breached"
              value={count(stats?.slaBreached)}
              caption="Open past their SLA"
            />
          </div>

          <ComplaintsBoardCard
            filters={filters}
            view={view}
            onViewChange={setView}
            sort={sort}
            onSortChange={setSort}
            toolbar={toolbar}
            onClearUrgent={() => setUrgentOnly(false)}
            onClearUnresolved={() => setUnresolvedOnly(false)}
            actions={actions}
            permissions={permissions}
            onFirstLoad={markListLoaded}
            mobileFirst={mobileFirst}
          />
        </div>

        <div className="grid min-w-0 grid-cols-1 content-start gap-4 md:grid-cols-2 2xl:flex 2xl:flex-col">
          {/* The sidebar pages carry these actions in the page header; the property tab has no
              header, so it keeps them here. */}
          {showTitle ? null : (
            <ComplaintQuickActionsCard
              onNew={permissions.canCreate ? () => setForm({ mode: "new" }) : undefined}
              onAssign={permissions.canAssign ? () => setAssignOpen(true) : undefined}
              onExport={permissions.canExport ? exportCsv : undefined}
              isExporting={exporting}
            />
          )}
          <ComplaintInsightsCard
            stats={stats}
            isLoading={statsQ.isLoading}
            isError={statsQ.isError}
          />
          <PriorityQueueCard
            rows={queueQ.data?.rows ?? []}
            total={queueQ.data?.total ?? 0}
            isLoading={queueQ.isPending}
            isError={queueQ.isError}
            onOpen={(c) => setDetails(c)}
            onViewAll={() => {
              setUrgentOnly(true);
              setStatus("ALL");
              setSort({ key: "sla", dir: "asc" });
              setView("list");
            }}
          />
          <ActivityTimelineCard
            title="Recent complaint activity"
            icon={Activity}
            items={timeline}
            isLoading={activityQ.isPending}
            isError={activityQ.isError}
            errorText="Couldn’t load complaint activity. Please refresh to try again."
            emptyText="No complaint activity yet."
            minItems={4}
            className="2xl:flex-1"
          />
        </div>
      </div>

      {form && permissions.canCreate ? (
        <ComplaintFormDialog
          key="new"
          property={{ id: propertyId, tenant_id: tenantId }}
          wardens={wardensQ.data}
          onClose={() => setForm(null)}
          onSaved={refresh}
        />
      ) : null}
      {details ? (
        <ComplaintDetailsSheet
          complaint={details}
          userId={userId}
          wardenName={nameOf(details.assigned_to)}
          area={area}
          permissions={permissions}
          onClose={closeDetails}
          onAssign={() => {
            setStatusChange({ complaint: details, target: "ASSIGNED" });
            closeDetails();
          }}
          onStatus={(target) => {
            setStatusChange({ complaint: details, target });
            closeDetails();
          }}
        />
      ) : null}
      {statusChange ? (
        <ComplaintStatusDialog
          key={`${statusChange.complaint.id}-${statusChange.target}`}
          complaint={statusChange.complaint}
          target={statusChange.target}
          wardens={wardensQ.data}
          area={area}
          onClose={() => setStatusChange(null)}
          onDone={refresh}
        />
      ) : null}
      {assignOpen && permissions.canAssign ? (
        <AssignWardenDialog
          propertyId={propertyId}
          wardens={wardensQ.data}
          onClose={() => setAssignOpen(false)}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}
