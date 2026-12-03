import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  BedDouble,
  BedSingle,
  ChevronLeft,
  ChevronRight,
  Clock,
  DoorClosed,
  DoorOpen,
  FileBarChart,
  LayoutGrid,
  List,
  Percent,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Upload,
  UserPlus,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { usePageChrome } from "@/components/dashboard/PageChromeContext";
import type { BedTile } from "@/components/hostel/BedGrid";
import { AllocateBedDialog } from "@/components/hostel/allocation/AllocateBedDialog";
import { AllocationRulesDialog } from "@/components/hostel/allocation/AllocationRulesDialog";
import {
  BedAllocationCard,
  BlockOccupancyCard,
} from "@/components/hostel/allocation/OccupancyCards";
import {
  RoomAllocationCard,
  RoomsTable,
  type RoomActionHandlers,
} from "@/components/hostel/allocation/RoomAllocationCard";
import { RoomViewDialog } from "@/components/hostel/allocation/RoomViewDialog";
import { KpiTile } from "@/components/hostel/overview/KpiTile";
import { StudentBulkImportModal } from "@/components/students/StudentBulkImportModal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  MAX_OCCUPANCY_FLOORS,
  ROOMS_PAGE_SIZE,
  invalidateAllocationCaches,
  useAllocationProperty,
  useAllocationRooms,
  useAllocationStatusCounts,
  useFloorOccupancy,
  useOccupancySummary,
  usePropertyHierarchy,
  type AllocationRoom,
  type RoomStatusFilter,
} from "@/lib/allocation-overview";
import {
  allocationReportsLink,
  allocationStudentLink,
  roomsBedsLink,
  type AllocationArea,
  type AllocationPermissions,
} from "@/lib/allocation-access";
import { cn } from "@/lib/utils";

const ALL = "all";

const STATUS_OPTIONS: { value: RoomStatusFilter; label: string }[] = [
  { value: "ALL", label: "All Status" },
  { value: "OCCUPIED", label: "Occupied" },
  { value: "PARTIAL", label: "Partially Filled" },
  { value: "VACANT", label: "Vacant" },
  { value: "MAINTENANCE", label: "Maintenance" },
  { value: "BLOCKED", label: "Blocked" },
];

interface DialogSession {
  key: number;
  intent: "allocate" | "swap";
  initialStudentId?: string;
  bed?: BedTile | null;
  room?: { id: string; roomNumber: string } | null;
  swapFromRoomId?: string | null;
}

const tileClass =
  "flex min-h-[84px] flex-col items-center justify-center gap-2 rounded-xl border border-border/80 bg-card px-2 py-3 text-center text-xs font-medium text-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:text-sm";

function TileBody({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <>
      <Icon className="h-6 w-6 text-primary" aria-hidden="true" />
      <span className="leading-tight">{children}</span>
    </>
  );
}

/**
 * Room Allocation for one property — /admin/allocations (the property picked in the
 * sidebar) and /warden/allocations (the Warden's assigned property): bed KPIs, occupancy
 * by block (or floor), quick actions and a server-paginated room grid / list. Allocating
 * and swapping use AllocateBedDialog; bulk allocation reuses the Students CSV import.
 * `area` picks the Admin or Warden routes for links; `permissions` hides what the user
 * can't do (UI only — the server functions, RPCs and RLS re-check everything).
 */
export function AllocationWorkspace({
  area,
  propertyId,
  permissions,
  initialStudentId,
}: {
  area: AllocationArea;
  propertyId: string | null;
  permissions: AllocationPermissions;
  initialStudentId?: string;
}) {
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [blockId, setBlockId] = useState<string | null>(null);
  const [floorId, setFloorId] = useState<string | null>(null);
  const [status, setStatus] = useState<RoomStatusFilter>("ALL");
  const [page, setPage] = useState(0);
  const [view, setView] = useState<"grid" | "list">("grid");

  const [session, setSession] = useState<DialogSession | null>(() =>
    initialStudentId ? { key: 0, intent: "allocate", initialStudentId } : null,
  );
  const [viewRoom, setViewRoom] = useState<AllocationRoom | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Property switch: drop filters and page in the same render, so no request is made for
  // the new property with the previous property's block / floor / page.
  const [filtersPropertyId, setFiltersPropertyId] = useState(propertyId);
  if (filtersPropertyId !== propertyId) {
    setFiltersPropertyId(propertyId);
    setSearch("");
    setDebouncedSearch("");
    setBlockId(null);
    setFloorId(null);
    setStatus("ALL");
    setPage(0);
    setViewRoom(null);
  }

  useEffect(() => {
    if (search === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  const propertyQ = useAllocationProperty(propertyId);
  const summaryQ = useOccupancySummary(propertyId);
  const allocCountsQ = useAllocationStatusCounts(propertyId);
  const hierarchyQ = usePropertyHierarchy(propertyId);
  const roomsQ = useAllocationRooms({
    propertyId,
    page,
    search: debouncedSearch,
    blockId,
    floorId,
    status,
  });

  const blocks = hierarchyQ.data?.blocks ?? [];
  const floors = hierarchyQ.data?.floors ?? [];
  const groupByFloor = hierarchyQ.isSuccess && blocks.length === 0;
  const floorOccupancyQ = useFloorOccupancy(propertyId, groupByFloor ? floors : null);
  const visibleFloors = blockId ? floors.filter((f) => f.block_id === blockId) : floors;

  // If the last page disappears (rooms removed / filtered elsewhere), step back.
  const roomsTotal = roomsQ.data?.total;
  useEffect(() => {
    if (roomsTotal === undefined || roomsTotal === 0) return;
    const lastPage = Math.ceil(roomsTotal / ROOMS_PAGE_SIZE) - 1;
    if (page > lastPage) setPage(lastPage);
  }, [roomsTotal, page]);

  const refresh = () => invalidateAllocationCaches(qc, propertyId);
  const openSession = (next: Omit<DialogSession, "key">) =>
    setSession((prev) => ({ ...next, key: (prev?.key ?? 0) + 1 }));

  const slug = propertyQ.data?.slug ?? null;
  const tenantId = propertyQ.data?.tenantId ?? null;

  const { canCreate, canEdit, canImport, canViewReports } = permissions;
  const manageBedsLink = permissions.canViewRoomsBeds ? roomsBedsLink(area, slug) : null;

  const handlers: RoomActionHandlers = {
    onView: setViewRoom,
    onAllocate: canCreate
      ? (room) =>
          openSession({ intent: "allocate", room: { id: room.id, roomNumber: room.roomNumber } })
      : undefined,
    onChangeBed: canEdit
      ? (room) => openSession({ intent: "swap", swapFromRoomId: room.id })
      : undefined,
    manageBedsLink,
  };
  const hasQuickActions = canCreate || canEdit || canImport || canViewReports;

  if (!propertyId) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <PageHeader />
        <div className="flex flex-col items-center rounded-2xl border border-border/80 bg-card px-6 py-12 text-center shadow-card-ambient">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <BedDouble className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-3 font-medium text-foreground">
            {area === "admin" ? "Choose a property" : "No property assigned"}
          </p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {area === "admin"
              ? "Pick a property from the sidebar to see its rooms, beds and allocations."
              : "No property is assigned to your account yet — contact your Hostel Admin."}
          </p>
        </div>
      </div>
    );
  }

  const totals = summaryQ.data?.totals ?? null;
  // null renders as "—" in KpiTile: a failed count is never shown as 0.
  const bedKpi = (pick: (t: NonNullable<typeof totals>) => number) =>
    totals ? pick(totals) : summaryQ.isError ? null : 0;
  const allocCounts = allocCountsQ.data;
  const allocKpi = (pick: (c: NonNullable<typeof allocCounts>) => number) =>
    allocCounts ? pick(allocCounts) : allocCountsQ.isError ? null : 0;

  const occupancyGroups = groupByFloor
    ? (floorOccupancyQ.data ?? [])
    : (summaryQ.data?.blocks ?? []);
  const occupancyLoading = groupByFloor
    ? floorOccupancyQ.isLoading
    : summaryQ.isLoading || hierarchyQ.isLoading;
  const occupancyError = groupByFloor ? floorOccupancyQ.isError : summaryQ.isError;

  const total = roomsQ.data?.total ?? 0;
  const rooms = roomsQ.data?.rows ?? [];
  const hasFilters = !!debouncedSearch.trim() || !!blockId || !!floorId || status !== "ALL";
  const activeFilterCount = (blockId ? 1 : 0) + (floorId ? 1 : 0) + (status !== "ALL" ? 1 : 0);
  const clearFilters = () => {
    setBlockId(null);
    setFloorId(null);
    setStatus("ALL");
    setPage(0);
  };

  // Rendered inline from lg up and inside the mobile filter sheet below it.
  const renderFilters = (triggerClass: (width: string) => string) => (
    <>
      <Select
        value={blockId ?? ALL}
        onValueChange={(v) => {
          setBlockId(v === ALL ? null : v);
          setFloorId(null);
          setPage(0);
        }}
        disabled={blocks.length === 0}
      >
        <SelectTrigger className={triggerClass("w-[9.5rem]")} aria-label="Filter by block">
          <SelectValue placeholder="All Blocks" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{blocks.length === 0 ? "No blocks" : "All Blocks"}</SelectItem>
          {blocks.map((b) => (
            <SelectItem key={b.id} value={b.id}>
              {b.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={floorId ?? ALL}
        onValueChange={(v) => {
          setFloorId(v === ALL ? null : v);
          setPage(0);
        }}
      >
        <SelectTrigger className={triggerClass("w-[9.5rem]")} aria-label="Filter by floor">
          <SelectValue placeholder="All Floors" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All Floors</SelectItem>
          {visibleFloors.map((f) => {
            const blockName = blockId ? null : blocks.find((b) => b.id === f.block_id)?.name;
            return (
              <SelectItem key={f.id} value={f.id}>
                {blockName ? `${blockName} · ${f.name}` : f.name}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      <Select
        value={status}
        onValueChange={(v) => {
          const next = STATUS_OPTIONS.find((o) => o.value === v);
          if (next) setStatus(next.value);
          setPage(0);
        }}
      >
        <SelectTrigger className={triggerClass("w-[10.5rem]")} aria-label="Filter by status">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUS_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
  const viewToggle = (
    <ToggleGroup
      type="single"
      value={view}
      onValueChange={(v) => {
        if (v === "grid" || v === "list") setView(v);
      }}
      className="rounded-xl border border-border/80 bg-card p-0.5"
      aria-label="Room view"
    >
      <ToggleGroupItem
        value="grid"
        aria-label="Grid view"
        className="h-10 w-10 rounded-lg lg:h-9 lg:w-9 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
      >
        <LayoutGrid className="h-4 w-4" />
      </ToggleGroupItem>
      <ToggleGroupItem
        value="list"
        aria-label="List view"
        className="h-10 w-10 rounded-lg lg:h-9 lg:w-9 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
      >
        <List className="h-4 w-4" />
      </ToggleGroupItem>
    </ToggleGroup>
  );

  // Phones: only "Change Room" and "Allocation Report" are unique to the Quick Actions
  // card (Allocate / Bulk already sit in the header), so the card hides when neither shows.
  const hasMobileQuickActions = canEdit || canViewReports;

  return (
    // Below lg this is a flex column so the summary cards can drop under the room list
    // (search + Filters stay near the top on phones); from lg up it is the original
    // block + space-y stack, so the desktop layout is unchanged.
    <div className="flex w-full flex-col gap-4 sm:gap-5 lg:block lg:space-y-5">
      <PageHeader
        actions={
          <>
            <Button
              variant="outline"
              className="h-10 rounded-xl max-sm:grow"
              onClick={() => setRulesOpen(true)}
            >
              <Settings className="h-4 w-4" aria-hidden="true" /> Allocation Rules
            </Button>
            {canImport ? (
              <Button
                variant="outline"
                className="h-10 rounded-xl max-sm:grow"
                disabled={!tenantId}
                onClick={() => setImportOpen(true)}
                title="Import students from a CSV — rows with a room number, bed code and fee plan are allocated"
              >
                <Upload className="h-4 w-4" aria-hidden="true" /> Bulk Allocation
              </Button>
            ) : null}
            {canCreate ? (
              <Button
                className="h-10 rounded-xl max-sm:grow"
                onClick={() => openSession({ intent: "allocate" })}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> New Allocation
              </Button>
            ) : null}
          </>
        }
      />

      {/* Phones: one swipeable row of KPIs instead of six stacked tiles. */}
      <div className="flex snap-x gap-3 overflow-x-auto pb-1 [scrollbar-width:none] sm:grid sm:grid-cols-2 sm:gap-4 sm:overflow-visible sm:pb-0 lg:grid-cols-3 2xl:grid-cols-6 *:max-sm:w-60 *:max-sm:shrink-0 *:max-sm:snap-start">
        <KpiTile
          icon={BedDouble}
          label="Total Beds"
          value={bedKpi((t) => t.beds)}
          isLoading={summaryQ.isLoading}
          caption={
            totals && totals.maintenance + totals.blocked > 0
              ? `${totals.maintenance} maintenance · ${totals.blocked} blocked`
              : "Every bed in the property"
          }
        />
        <KpiTile
          icon={Users}
          label="Allocated"
          value={bedKpi((t) => t.occupied)}
          isLoading={summaryQ.isLoading}
          caption="Held by an open allocation"
        />
        <KpiTile
          icon={BedSingle}
          label="Available"
          value={bedKpi((t) => t.vacant)}
          isLoading={summaryQ.isLoading}
          caption="Vacant, ready to allot"
        />
        <KpiTile
          icon={Percent}
          label="Occupancy"
          value={bedKpi((t) => t.occupancyPct)}
          suffix="%"
          isLoading={summaryQ.isLoading}
          caption="Of usable beds"
        />
        <KpiTile
          icon={DoorOpen}
          label="Moving Out"
          value={allocKpi((c) => c.noticeGiven)}
          isLoading={allocCountsQ.isLoading}
          caption="Residents on notice"
        />
        <KpiTile
          icon={Clock}
          label="Pending Requests"
          value={allocKpi((c) => c.pending)}
          isLoading={allocCountsQ.isLoading}
          caption="Awaiting agreement or payment"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 max-lg:order-1 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1.05fr)_minmax(0,0.85fr)]">
        <BlockOccupancyCard
          groupBy={groupByFloor ? "floor" : "block"}
          groups={occupancyGroups}
          isLoading={occupancyLoading}
          isError={occupancyError}
          hiddenCount={groupByFloor ? Math.max(0, floors.length - MAX_OCCUPANCY_FLOORS) : 0}
          onRetry={() => {
            summaryQ.refetch();
            hierarchyQ.refetch();
            if (groupByFloor) floorOccupancyQ.refetch();
          }}
        />
        <BedAllocationCard
          totals={totals}
          isLoading={summaryQ.isLoading}
          isError={summaryQ.isError}
          onRetry={() => summaryQ.refetch()}
        />
        <Card
          className={cn(
            "flex h-full flex-col rounded-2xl border-border/80 shadow-card-ambient lg:col-span-2 xl:col-span-1",
            hasQuickActions && !hasMobileQuickActions && "max-lg:hidden",
          )}
        >
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
              <Zap className="h-5 w-5 text-primary" aria-hidden="true" />
              Quick Actions
            </CardTitle>
          </CardHeader>
          <CardContent>
            {hasQuickActions ? (
              <div className="grid grid-cols-2 gap-2.5">
                {canCreate ? (
                  <button
                    type="button"
                    className={cn(tileClass, "max-lg:hidden")}
                    onClick={() => openSession({ intent: "allocate" })}
                  >
                    <TileBody icon={BedSingle}>Allocate Bed</TileBody>
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    className={tileClass}
                    onClick={() => openSession({ intent: "swap" })}
                    title="Move a resident to another vacant bed"
                  >
                    <TileBody icon={ArrowRightLeft}>Change Room</TileBody>
                  </button>
                ) : null}
                {canImport ? (
                  <button
                    type="button"
                    className={cn(tileClass, "max-lg:hidden")}
                    disabled={!tenantId}
                    onClick={() => setImportOpen(true)}
                    title="Import students from a CSV — rows with a room number, bed code and fee plan are allocated"
                  >
                    <TileBody icon={UserPlus}>Bulk Allocate</TileBody>
                  </button>
                ) : null}
                {canViewReports ? (
                  <Link
                    {...allocationReportsLink(area)}
                    className={tileClass}
                    title="Occupancy report by block"
                  >
                    <TileBody icon={FileBarChart}>Allocation Report</TileBody>
                  </Link>
                ) : null}
              </div>
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">
                No allocation actions are enabled for your account. Ask your Hostel Admin for
                access.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search rooms..."
              aria-label="Search rooms by room number"
              className="h-10 rounded-xl pl-10"
            />
          </div>
          {/* Below lg the block / floor / status filters and the view switch live in a sheet. */}
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" className="h-10 shrink-0 rounded-xl lg:hidden">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                Filters
                {activeFilterCount > 0 ? (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground tabular-nums">
                    {activeFilterCount}
                    <span className="sr-only"> active</span>
                  </span>
                ) : null}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl">
              <SheetHeader className="text-left">
                <SheetTitle>Filter rooms</SheetTitle>
                <SheetDescription>
                  Narrow the room list by block, floor and status.
                </SheetDescription>
              </SheetHeader>
              <div className="mt-4 grid gap-3">
                {renderFilters(() => "h-11 w-full rounded-xl")}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-foreground">View</span>
                  {viewToggle}
                </div>
              </div>
              <SheetFooter className="mt-5 flex-row gap-2 sm:justify-between">
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl"
                  disabled={activeFilterCount === 0}
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
                <SheetClose asChild>
                  <Button className="h-11 flex-1 rounded-xl">Show rooms</Button>
                </SheetClose>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </div>
        <div className="hidden flex-wrap items-center gap-2 lg:flex">
          {renderFilters((width) => cn("h-10 rounded-xl", width))}
          {viewToggle}
        </div>
      </div>

      {roomsQ.isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[118px] rounded-2xl" />
          ))}
        </div>
      ) : roomsQ.isError ? (
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center shadow-card-ambient">
          <p className="text-sm text-foreground">We couldn't load rooms. Please try again.</p>
          <Button variant="outline" className="mt-4 rounded-xl" onClick={() => roomsQ.refetch()}>
            Try again
          </Button>
        </div>
      ) : rooms.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-border/80 bg-card px-6 py-12 text-center shadow-card-ambient">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
            <DoorClosed className="h-6 w-6" aria-hidden="true" />
          </span>
          {hasFilters ? (
            <>
              <p className="mt-3 font-medium text-foreground">No rooms match these filters</p>
              <Button
                variant="outline"
                className="mt-4 rounded-xl"
                onClick={() => {
                  setSearch("");
                  setDebouncedSearch("");
                  setBlockId(null);
                  setFloorId(null);
                  setStatus("ALL");
                  setPage(0);
                }}
              >
                Clear filters
              </Button>
            </>
          ) : (
            <>
              <p className="mt-3 font-medium text-foreground">No rooms yet</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                {area === "admin"
                  ? "Add blocks, floors, rooms and beds in the property setup. They'll show up here ready to allocate."
                  : "Your Hostel Admin hasn't added rooms and beds in your area yet."}
              </p>
              {area === "admin" && slug ? (
                <Button asChild className="mt-4 rounded-xl">
                  <Link to="/admin/properties/$slug/structure" params={{ slug }}>
                    <Settings className="h-4 w-4" /> Set up rooms &amp; beds
                  </Link>
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className={cn("transition-opacity", roomsQ.isPlaceholderData && "opacity-60")}>
          {view === "grid" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3 2xl:grid-cols-4">
              {rooms.map((room) => (
                <RoomAllocationCard key={room.id} room={room} handlers={handlers} />
              ))}
            </div>
          ) : (
            <RoomsTable rooms={rooms} handlers={handlers} />
          )}
        </div>
      )}

      {total > 0 && !roomsQ.isError ? (
        <RoomsPagination page={page} total={total} onPageChange={setPage} />
      ) : null}

      {session ? (
        <AllocateBedDialog
          key={session.key}
          open
          onOpenChange={(v) => !v && setSession(null)}
          propertyId={propertyId}
          bed={session.bed ?? null}
          initialStudentId={session.initialStudentId}
          room={session.room ?? null}
          intent={session.intent}
          swapFromRoomId={session.swapFromRoomId ?? null}
          feePlansViaServerFn={area === "warden"}
          canCreate={canCreate}
          canEdit={canEdit}
          canManageBedStatus={permissions.canManageBedStatus}
          onChanged={refresh}
        />
      ) : null}

      <RoomViewDialog
        room={viewRoom}
        onOpenChange={(v) => !v && setViewRoom(null)}
        manageBedsLink={manageBedsLink}
        studentLink={
          permissions.canViewStudents ? (id) => allocationStudentLink(area, id) : undefined
        }
        onAllocateBed={
          canCreate
            ? (bed) => {
                setViewRoom(null);
                openSession({ intent: "allocate", bed });
              }
            : undefined
        }
        onChangeBed={
          canEdit
            ? (studentId) => {
                setViewRoom(null);
                openSession({ intent: "swap", initialStudentId: studentId });
              }
            : undefined
        }
      />

      <AllocationRulesDialog
        open={rulesOpen}
        onOpenChange={setRulesOpen}
        area={area}
        canViewFeePlans={permissions.canViewFeePlans}
      />

      {canImport && tenantId ? (
        <StudentBulkImportModal
          open={importOpen}
          onOpenChange={setImportOpen}
          tenantId={tenantId}
          propertyId={propertyId}
          onDone={() => {
            refresh();
            qc.invalidateQueries({ queryKey: ["students-list"] });
          }}
        />
      ) : null}
    </div>
  );
}

function PageHeader({ actions }: { actions?: ReactNode }) {
  const { hideTitle } = usePageChrome();
  if (hideTitle) {
    // The shell's top bar shows "Room Allocation" (Warden): sr-only <h1> + actions only.
    return (
      <>
        <h1 className="sr-only">Room Allocation</h1>
        {actions ? <div className="flex flex-wrap gap-2 lg:justify-end">{actions}</div> : null}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-4">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
          <BedDouble className="h-7 w-7" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
            Room Allocation
          </h1>
          <p className="text-sm text-muted-foreground">
            Allocate beds, manage room changes and track occupancy
          </p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** "Showing 1–12 of 160 rooms" plus page numbers (with ellipses past seven pages). */
function RoomsPagination({
  page,
  total,
  onPageChange,
}: {
  page: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const pageCount = Math.max(1, Math.ceil(total / ROOMS_PAGE_SIZE));
  const from = page * ROOMS_PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * ROOMS_PAGE_SIZE);

  const pages: (number | "gap")[] = [];
  if (pageCount <= 7) {
    for (let i = 0; i < pageCount; i++) pages.push(i);
  } else {
    const start = Math.max(1, Math.min(page - 1, pageCount - 4));
    const end = Math.min(pageCount - 2, Math.max(page + 1, 3));
    pages.push(0);
    if (start > 1) pages.push("gap");
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < pageCount - 2) pages.push("gap");
    pages.push(pageCount - 1);
  }

  return (
    <div className="flex flex-col items-center justify-between gap-3 px-1 text-sm text-muted-foreground sm:flex-row">
      <span className="tabular-nums">
        Showing {from}–{to} of {total.toLocaleString("en-IN")} {total === 1 ? "room" : "rooms"}
      </span>
      {pageCount > 1 ? (
        <nav className="flex items-center gap-1" aria-label="Rooms pages">
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-lg lg:h-9 lg:w-9"
            disabled={page <= 0}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {pages.map((p, i) =>
            p === "gap" ? (
              <span key={`gap-${i}`} className="px-1.5 max-sm:hidden" aria-hidden="true">
                …
              </span>
            ) : (
              <Button
                key={p}
                variant={p === page ? "default" : "outline"}
                size="icon"
                className={cn(
                  "h-10 w-10 rounded-lg tabular-nums lg:h-9 lg:w-9",
                  // Phones keep just the current page between the arrows.
                  p !== page && "max-sm:hidden",
                )}
                aria-label={`Page ${p + 1}`}
                aria-current={p === page ? "page" : undefined}
                onClick={() => onPageChange(p)}
              >
                {p + 1}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-lg lg:h-9 lg:w-9"
            disabled={page + 1 >= pageCount}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
