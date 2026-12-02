import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { floorShortLabel, sortFloors } from "@/lib/floor-order";
import { countBeds, type BedCounts, type BedStatusValue } from "@/lib/rooms-beds";

/**
 * Data for the admin Room Allocation workspace (/admin/allocations). Plain RLS reads
 * scoped to one property. Every key starts with "allocation-beds", so the allocation
 * board's own cache invalidation (after allocate / swap / bed-status changes, move-outs)
 * refreshes these too.
 *
 * Counting rule: a bed is "allocated" when beds.status = OCCUPIED. The database keeps
 * that in lock-step with an open allocation (PENDING_AGREEMENT … MOVE_OUT_INSPECTION —
 * see fn_guard_bed_status / trg_allocations_flip_bed), so pending allocations already
 * hold their bed. Occupancy % = occupied / (occupied + vacant), the app-wide rule
 * (v_occupancy_summary, dashboard, Rooms & Beds tab).
 */

export const ROOMS_PAGE_SIZE = 12;

const asBedStatus = (s: string): BedStatusValue =>
  s === "OCCUPIED" || s === "MAINTENANCE" || s === "BLOCKED" ? s : "VACANT";

/** Drop characters that are wildcards in ilike or separators in PostgREST's or(). */
function ilikeToken(value: string): string {
  return value.replace(/[%_,.()*\\]/g, "").trim();
}

export function occupancyPct(occupied: number, vacant: number): number {
  const usable = occupied + vacant;
  return usable > 0 ? Math.round((occupied / usable) * 100) : 0;
}

export interface AllocationProperty {
  id: string;
  name: string;
  slug: string;
  tenantId: string;
}

export function useAllocationProperty(propertyId: string | null) {
  return useQuery({
    queryKey: ["allocation-property", propertyId],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<AllocationProperty | null> => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name, slug, tenant_id")
        .eq("id", propertyId)
        .maybeSingle();
      if (error) throw new Error("We couldn't load this property. Please try again.");
      return data
        ? { id: data.id, name: data.name, slug: String(data.slug), tenantId: data.tenant_id }
        : null;
    },
  });
}

export interface OccupancyGroup {
  id: string;
  name: string;
  occupied: number;
  vacant: number;
  /** Every non-deleted bed in the group, maintenance / blocked included. */
  total: number;
}

export interface OccupancySummary {
  totals: BedCounts;
  /** Per-block rows from v_occupancy_summary (beds with no block are one "No block" row). */
  blocks: OccupancyGroup[];
}

/** Whole-property bed counts plus the per-block split, from v_occupancy_summary. */
export function useOccupancySummary(propertyId: string | null) {
  return useQuery({
    queryKey: ["allocation-beds", "workspace", "summary", propertyId],
    enabled: !!propertyId,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async (): Promise<OccupancySummary> => {
      if (!propertyId) throw new Error("Missing property");
      const [viewRes, blocksRes] = await Promise.all([
        supabase
          .from("v_occupancy_summary")
          .select(
            "block_id, total_beds, occupied_beds, vacant_beds, maintenance_beds, blocked_beds",
          )
          .eq("property_id", propertyId),
        supabase
          .from("blocks")
          .select("id, name, display_order")
          .eq("property_id", propertyId)
          .is("deleted_at", null)
          .order("display_order")
          .order("name"),
      ]);
      if (viewRes.error || blocksRes.error) {
        throw new Error("We couldn't load bed counts. Please try again.");
      }
      const rows = viewRes.data ?? [];
      const blockOrder = blocksRes.data ?? [];
      const byBlock = new Map(rows.map((r) => [r.block_id ?? "none", r]));
      const totals = { beds: 0, occupied: 0, vacant: 0, maintenance: 0, blocked: 0 };
      for (const r of rows) {
        totals.beds += r.total_beds ?? 0;
        totals.occupied += r.occupied_beds ?? 0;
        totals.vacant += r.vacant_beds ?? 0;
        totals.maintenance += r.maintenance_beds ?? 0;
        totals.blocked += r.blocked_beds ?? 0;
      }
      const toGroup = (id: string, name: string): OccupancyGroup => {
        const r = byBlock.get(id);
        return {
          id,
          name,
          occupied: r?.occupied_beds ?? 0,
          vacant: r?.vacant_beds ?? 0,
          total: r?.total_beds ?? 0,
        };
      };
      const blocks = blockOrder.map((b) => toGroup(b.id, b.name));
      if (byBlock.has("none") && blockOrder.length > 0) blocks.push(toGroup("none", "No block"));
      return {
        totals: { ...totals, occupancyPct: occupancyPct(totals.occupied, totals.vacant) },
        blocks,
      };
    },
  });
}

/** Allocations waiting on the student (agreement / first payment) and residents on notice. */
export function useAllocationStatusCounts(propertyId: string | null) {
  return useQuery({
    queryKey: ["allocation-beds", "workspace", "allocation-counts", propertyId],
    enabled: !!propertyId,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      if (!propertyId) throw new Error("Missing property");
      const count = (statuses: string[]) =>
        supabase
          .from("allocations")
          .select("id", { count: "exact", head: true })
          .eq("property_id", propertyId)
          .in("status", statuses)
          .is("deleted_at", null);
      const [pending, notice] = await Promise.all([
        count(["PENDING_AGREEMENT", "PENDING_PAYMENT"]),
        count(["NOTICE_GIVEN"]),
      ]);
      if (pending.error || notice.error) {
        throw new Error("We couldn't load allocation counts. Please try again.");
      }
      return { pending: pending.count ?? 0, noticeGiven: notice.count ?? 0 };
    },
  });
}

export interface HierarchyFloor {
  id: string;
  block_id: string | null;
  name: string;
  display_order: number;
}

/** Blocks and floors of the property (for the filters and the per-floor occupancy card). */
export function usePropertyHierarchy(propertyId: string | null) {
  return useQuery({
    queryKey: ["allocation-beds", "workspace", "hierarchy", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) throw new Error("Missing property");
      const [blocksRes, floorsRes] = await Promise.all([
        supabase
          .from("blocks")
          .select("id, name, code")
          .eq("property_id", propertyId)
          .is("deleted_at", null)
          .order("display_order")
          .order("name"),
        supabase
          .from("floors")
          .select("id, block_id, name, display_order")
          .eq("property_id", propertyId)
          .is("deleted_at", null),
      ]);
      if (blocksRes.error || floorsRes.error) {
        throw new Error("We couldn't load blocks and floors. Please try again.");
      }
      return {
        blocks: blocksRes.data ?? [],
        floors: sortFloors<HierarchyFloor>(floorsRes.data ?? []),
      };
    },
  });
}

/** Floors shown in the per-floor occupancy card (two head-count requests per floor). */
export const MAX_OCCUPANCY_FLOORS = 12;

/**
 * Per-floor occupied / vacant / total counts — used instead of the block split when the
 * property has no blocks. Counted in the database (head requests), never by loading beds.
 */
export function useFloorOccupancy(propertyId: string | null, floors: HierarchyFloor[] | null) {
  const shown = (floors ?? []).slice(0, MAX_OCCUPANCY_FLOORS);
  return useQuery({
    queryKey: [
      "allocation-beds",
      "workspace",
      "floor-occupancy",
      propertyId,
      shown.map((f) => f.id).join(","),
    ],
    enabled: !!propertyId && floors !== null && shown.length > 0,
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async (): Promise<OccupancyGroup[]> => {
      if (!propertyId) throw new Error("Missing property");
      const count = (floorId: string, status?: BedStatusValue) => {
        let q = supabase
          .from("beds")
          .select("id", { count: "exact", head: true })
          .eq("property_id", propertyId)
          .eq("floor_id", floorId)
          .is("deleted_at", null);
        if (status) q = q.eq("status", status);
        return q;
      };
      const results = await Promise.all(
        shown.map((f) =>
          Promise.all([count(f.id, "OCCUPIED"), count(f.id, "VACANT"), count(f.id)]),
        ),
      );
      return shown.map((f, i) => {
        const [occ, vac, all] = results[i] ?? [];
        if (!occ || !vac || !all || occ.error || vac.error || all.error) {
          throw new Error("We couldn't load floor occupancy. Please try again.");
        }
        return {
          id: f.id,
          name: f.name,
          occupied: occ.count ?? 0,
          vacant: vac.count ?? 0,
          total: all.count ?? 0,
        };
      });
    },
  });
}

/** What a room card shows; filterable values first (see ROOM_STATUS_FILTERS). */
export type RoomOccupancyStatus =
  | "OCCUPIED"
  | "PARTIAL"
  | "VACANT"
  | "MAINTENANCE"
  | "BLOCKED"
  | "INACTIVE"
  | "UNAVAILABLE"
  | "NO_BEDS";

export type RoomStatusFilter =
  "ALL" | "OCCUPIED" | "PARTIAL" | "VACANT" | "MAINTENANCE" | "BLOCKED";

/**
 * A room that is not ACTIVE shows its own status (maintenance / blocked / inactive);
 * otherwise its beds decide: no vacant bed left → Occupied, some → Partially filled,
 * none occupied → Vacant. Mirrored exactly by the server-side status filter below.
 */
export function roomOccupancyStatus(roomStatus: string, counts: BedCounts): RoomOccupancyStatus {
  if (roomStatus === "MAINTENANCE") return "MAINTENANCE";
  if (roomStatus === "BLOCKED") return "BLOCKED";
  if (roomStatus !== "ACTIVE") return "INACTIVE";
  if (counts.occupied > 0) return counts.vacant > 0 ? "PARTIAL" : "OCCUPIED";
  if (counts.vacant > 0) return "VACANT";
  return counts.beds === 0 ? "NO_BEDS" : "UNAVAILABLE";
}

export interface AllocationRoomBed {
  id: string;
  code: string;
  status: BedStatusValue;
  notes: string | null;
  maintenanceUntil: string | null;
}

export interface AllocationRoom {
  id: string;
  roomNumber: string;
  roomType: string;
  capacity: number;
  roomStatus: string;
  blockId: string | null;
  floorId: string;
  blockName: string | null;
  blockCode: string | null;
  floorName: string | null;
  beds: AllocationRoomBed[];
  counts: BedCounts;
  status: RoomOccupancyStatus;
}

/** "Room 117 - B1": the block code (or name), else the floor's short label ("F1", "GF"). */
export function roomTitle(room: AllocationRoom): string {
  const suffix =
    room.blockCode?.trim() ||
    room.blockName?.trim() ||
    (room.floorName ? floorShortLabel(room.floorName) : "");
  return suffix ? `Room ${room.roomNumber} - ${suffix}` : `Room ${room.roomNumber}`;
}

export interface RoomsQueryArgs {
  propertyId: string | null;
  page: number;
  search: string;
  blockId: string | null;
  floorId: string | null;
  status: RoomStatusFilter;
}

/** One page of rooms with their beds; filtering, counting and paging happen in the database. */
export function useAllocationRooms({
  propertyId,
  page,
  search,
  blockId,
  floorId,
  status,
}: RoomsQueryArgs) {
  return useQuery({
    queryKey: [
      "allocation-beds",
      "workspace",
      "rooms",
      propertyId,
      page,
      search,
      blockId,
      floorId,
      status,
    ],
    enabled: !!propertyId,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<{ rows: AllocationRoom[]; total: number }> => {
      if (!propertyId) return { rows: [], total: 0 };
      const from = page * ROOMS_PAGE_SIZE;
      // `occ` / `vac` are the room's occupied / vacant beds, used only to filter by
      // occupancy status (PostgREST: `occ=is.null` = none, `occ=not.is.null` = at least one).
      let query = supabase
        .from("rooms")
        .select(
          "id, room_number, room_type, capacity, status, block_id, floor_id, blocks(name, code), floors(name), beds(id, code, status, notes, maintenance_until), occ:beds(id), vac:beds(id)",
          { count: "exact" },
        )
        .eq("property_id", propertyId)
        .is("deleted_at", null)
        .is("beds.deleted_at", null)
        .eq("occ.status", "OCCUPIED")
        .is("occ.deleted_at", null)
        .eq("vac.status", "VACANT")
        .is("vac.deleted_at", null)
        .order("room_number")
        .order("id")
        .range(from, from + ROOMS_PAGE_SIZE - 1);
      if (blockId) query = query.eq("block_id", blockId);
      if (floorId) query = query.eq("floor_id", floorId);
      const token = ilikeToken(search);
      if (token) query = query.ilike("room_number", `%${token}%`);
      switch (status) {
        case "OCCUPIED":
          query = query.eq("status", "ACTIVE").not("occ", "is", null).is("vac", null);
          break;
        case "PARTIAL":
          query = query.eq("status", "ACTIVE").not("occ", "is", null).not("vac", "is", null);
          break;
        case "VACANT":
          query = query.eq("status", "ACTIVE").is("occ", null).not("vac", "is", null);
          break;
        case "MAINTENANCE":
        case "BLOCKED":
          query = query.eq("status", status);
          break;
        default:
          break;
      }
      const { data, error, count } = await query;
      if (error) throw new Error("We couldn't load rooms. Please try again.");
      return {
        total: count ?? 0,
        rows: (data ?? []).map((r) => {
          const beds = (r.beds ?? [])
            .map((b) => ({
              id: b.id,
              code: b.code,
              status: asBedStatus(String(b.status)),
              notes: b.notes,
              maintenanceUntil: b.maintenance_until,
            }))
            .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
          const counts = countBeds(beds);
          return {
            id: r.id,
            roomNumber: r.room_number,
            roomType: r.room_type,
            capacity: r.capacity,
            roomStatus: r.status,
            blockId: r.block_id,
            floorId: r.floor_id,
            blockName: r.blocks?.name ?? null,
            blockCode: r.blocks?.code ?? null,
            floorName: r.floors?.name ?? null,
            beds,
            counts,
            status: roomOccupancyStatus(r.status, counts),
          };
        }),
      };
    },
  });
}

/**
 * After an allocation, swap, bed-status change or bulk import: everything that shows beds
 * or occupancy (allocation, rooms & beds, structure, overview), plus the whole Students tab.
 */
export function invalidateAllocationCaches(qc: QueryClient, propertyId: string | null) {
  qc.invalidateQueries({ queryKey: ["allocation-beds"] });
  qc.invalidateQueries({ queryKey: ["structure"] });
  qc.invalidateQueries({ queryKey: ["rooms-beds"] });
  qc.invalidateQueries({ queryKey: ["students-tab"] });
  qc.invalidateQueries({ queryKey: ["report-occupancy"] });
  if (propertyId) {
    qc.invalidateQueries({ queryKey: ["property-overview", propertyId] });
    qc.invalidateQueries({ queryKey: ["property-students", propertyId] });
  }
}
