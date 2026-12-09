// Phase 11A — client hooks for operations (attendance, gate, mess, visitors).
import { useEffect, useId } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { attendanceRoomCountSchema } from "@/schemas/attendance";
import { createInvalidationBatcher } from "@/lib/realtime-coalesce";

export type AttendanceRow = Database["public"]["Tables"]["attendance"]["Row"];
export type GatePassRow = Database["public"]["Tables"]["gate_passes"]["Row"];
export type GateEventRow = Database["public"]["Tables"]["gate_events"]["Row"];
export type VisitorRow = Database["public"]["Tables"]["visitors"]["Row"];
export type MessMenuRow = Database["public"]["Tables"]["mess_menus"]["Row"];
export type MessMenuItemRow = Database["public"]["Tables"]["mess_menu_items"]["Row"];
export type MessFeedbackRow = Database["public"]["Tables"]["mess_feedback"]["Row"];
export type MessHeadcountRow = Database["public"]["Tables"]["mess_headcounts"]["Row"];

/**
 * Property-local calendar date ("YYYY-MM-DD") for a given IANA timezone —
 * `new Date().toISOString().slice(0,10)` is UTC, not the property's local
 * date, so between 00:00-05:29 IST it silently returns yesterday. `en-CA`
 * formats as ISO (YYYY-MM-DD) directly. Falls back to Asia/Kolkata for a
 * missing or invalid zone rather than throwing.
 */
export function localDateInTimezone(timeZone: string | null | undefined): string {
  const zone = timeZone || "Asia/Kolkata";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
}

/**
 * The given property's configured timezone, for property-local date
 * calculations (mess menus, etc). `data` is `undefined` while
 * loading/disabled — `localDateInTimezone()` already falls back to
 * Asia/Kolkata for that case, matching `properties.timezone`'s own DB
 * default, so callers don't need to special-case the loading state.
 */
export function usePropertyTimezone(propertyId: string | null) {
  return useQuery({
    queryKey: ["property-timezone", propertyId],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties")
        .select("timezone")
        .eq("id", propertyId!)
        .single();
      if (error) throw error;
      return data.timezone ?? "Asia/Kolkata";
    },
  });
}

/** Formats a mess_menus.serve_time ("HH:MM:SS"/"HH:MM") as "h:MM AM/PM". */
export function formatServeTime(t: string | null | undefined): string {
  if (!t) return "Time not set";
  const [hStr, mStr] = t.split(":");
  const h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return "Time not set";
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr ?? "00"} ${ampm}`;
}

export function useAttendance(propertyId: string | null, date: string) {
  return useQuery({
    queryKey: ["attendance", propertyId, date],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance")
        .select("*")
        .eq("property_id", propertyId!)
        .eq("attendance_date", date);
      if (error) throw error;
      return (data ?? []) as AttendanceRow[];
    },
  });
}

export const STUDENTS_IN_PROPERTY_PAGE_SIZE = 50;

/** Strip characters that would break a PostgREST `.or()` ilike list. */
function ilikeToken(value: string): string {
  return value.replace(/[%_,.()]/g, "").trim();
}

/**
 * Active students in a property, one page at a time.
 * `total` is the exact filtered count (for PaginationBar), not `rows.length`.
 */
export function useStudentsInProperty(
  propertyId: string | null,
  options?: { page?: number; pageSize?: number; search?: string; roomNumber?: string },
) {
  const page = options?.page ?? 0;
  const pageSize = options?.pageSize ?? STUDENTS_IN_PROPERTY_PAGE_SIZE;
  const search = options?.search?.trim() ?? "";
  const roomNumber = options?.roomNumber ?? "";
  return useQuery({
    queryKey: ["students-in-property", propertyId, page, pageSize, search, roomNumber],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) return { rows: [], total: 0 };
      const from = page * pageSize;
      const to = from + pageSize - 1;
      // A room filter is applied in the database (inner joins), so every
      // matching student is reachable through normal pagination — not just the
      // ones on the current page.
      let query = supabase
        .from("students")
        .select(
          roomNumber
            ? "id, full_name, admission_number, photo_path, status, allocations!inner(status, room_id, block_id, beds(code), rooms!inner(room_number), blocks(name))"
            : "id, full_name, admission_number, photo_path, status, allocations(status, room_id, block_id, beds(code), rooms(room_number), blocks(name))",
          { count: "exact" },
        )
        .eq("property_id", propertyId)
        .eq("status", "ACTIVE")
        .is("deleted_at", null)
        .order("full_name")
        .range(from, to);
      if (roomNumber) {
        query = query
          .eq("allocations.status", "ACTIVE")
          .is("allocations.deleted_at", null)
          .eq("allocations.rooms.room_number", roomNumber);
      }
      const token = ilikeToken(search);
      if (token) {
        query = query.or(`full_name.ilike.%${token}%,admission_number.ilike.%${token}%`);
      }
      const { data, error, count } = await query;
      if (error) throw error;
      return { rows: data ?? [], total: count ?? 0 };
    },
  });
}

/**
 * Occupied rooms of a property with their eligible-student counts, from the
 * SECURITY INVOKER attendance_room_counts() RPC (rooms x allocations x students
 * under the caller's own RLS). Independent of student pagination, so the list
 * never changes when the roster page does. Short staleTime plus refetch-on-open
 * (see RoomSelector) keeps counts fresh as allocations / move-outs change.
 */
export function useAttendanceRoomCounts(propertyId: string | null) {
  return useQuery({
    queryKey: ["attendance-room-counts", propertyId],
    enabled: !!propertyId,
    staleTime: 15_000,
    queryFn: async () => {
      // Not in the generated types until types.ts is regenerated after
      // 20261102110000 is applied; rows are validated with Zod instead.
      const { data, error } = await supabase.rpc(
        "attendance_room_counts" as never,
        { p_property_id: propertyId ?? "" } as never,
      );
      if (error) throw new Error(error.message);
      return z
        .array(attendanceRoomCountSchema)
        .parse(data ?? [])
        .sort((x, y) => x.room_number.localeCompare(y.room_number, undefined, { numeric: true }));
    },
  });
}

export function useGatePasses(propertyId: string | null, statuses?: string[]) {
  const qc = useQueryClient();
  // warden.gate.tsx calls this hook twice for the same propertyId (once for
  // "pending", once for "active") — a channel name keyed only on propertyId
  // collides between the two, and Supabase throws "cannot add
  // postgres_changes callbacks... after subscribe()" on the second .on()
  // call against the already-subscribed shared channel. useId() guarantees
  // every hook instance gets its own channel regardless of how many times
  // (or with what filters) it's mounted concurrently.
  const instanceId = useId();
  const q = useQuery({
    queryKey: ["gate-passes", propertyId, statuses?.join(",") ?? ""],
    enabled: !!propertyId,
    queryFn: async () => {
      let query = supabase
        .from("gate_passes")
        .select("*, students(full_name, allocations(status, rooms(room_number)))")
        .eq("property_id", propertyId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100);
      if (statuses?.length) query = query.in("status", statuses);
      const { data, error } = await query;
      if (error) throw error;
      return data ?? [];
    },
  });
  useEffect(() => {
    if (!propertyId) return;
    // Coalesced: each event would otherwise re-run the nested 100-row query (evening gate rush).
    const batcher = createInvalidationBatcher(qc);
    const ch = supabase
      .channel(`gp-${propertyId}-${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "gate_passes",
          filter: `property_id=eq.${propertyId}`,
        },
        () => batcher.schedule([["gate-passes"]]),
      )
      .subscribe();
    return () => {
      batcher.cancel();
      supabase.removeChannel(ch);
    };
  }, [propertyId, qc, instanceId]);
  return q;
}

export function useGateEventsFeed(propertyId: string | null) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["gate-events", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_events")
        .select(
          "*, students(full_name, allocations(status, rooms(room_number))), visitors(name, phone, students(full_name, allocations(status, rooms(room_number))))",
        )
        .eq("property_id", propertyId!)
        .order("event_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });
  useEffect(() => {
    if (!propertyId) return;
    const batcher = createInvalidationBatcher(qc);
    const ch = supabase
      .channel(`ge-${propertyId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "gate_events",
          filter: `property_id=eq.${propertyId}`,
        },
        () => batcher.schedule([["gate-events"]]),
      )
      .subscribe();
    return () => {
      batcher.cancel();
      supabase.removeChannel(ch);
    };
  }, [propertyId, qc]);
  return q;
}

export function useMessMenusForDate(propertyId: string | null, date: string) {
  return useQuery({
    queryKey: ["mess-menus", propertyId, date],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("mess_menus")
        .select("*, mess_menu_items(*), mess_headcounts(*)")
        .eq("property_id", propertyId!)
        .eq("menu_date", date)
        .order("meal");
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useVisitors(propertyId: string | null) {
  return useQuery({
    queryKey: ["visitors", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("visitors")
        .select("*, students(full_name, allocations(status, rooms(room_number)))")
        .eq("property_id", propertyId!)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });
}
