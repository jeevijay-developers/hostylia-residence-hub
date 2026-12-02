import { useCallback } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import { ATTENDANCE_STATUS_LABEL } from "@/lib/attendance-status";
import { bulkMarkAttendance } from "@/lib/operations.functions";
import { TODAY_STATUS_ORDER, type TodayStatus } from "@/lib/property-attendance";

import {
  getAttendanceAverage,
  getAttendanceDayRoster,
  getAttendanceDaySummary,
  getAttendanceScope,
  getAttendanceWindow,
  type AttendanceDayRosterInput,
  type AttendanceDayRow,
} from "@/lib/attendance-day.functions";

/**
 * Client hooks for the Attendance workspace (Admin + Warden). Every key starts with
 * "attendance", so the invalidations the marking flows already do
 * (["attendance"]) — including leave approvals — refresh all of them.
 * Definitions live in src/lib/attendance-day.functions.ts.
 */

export type {
  AttendanceAverage,
  AttendanceDayRoster,
  AttendanceDayRow,
  AttendanceDaySummary,
  AttendanceScope,
  AttendanceWindow,
  BlockRights,
} from "@/lib/attendance-day.functions";

export const ATTENDANCE_PAGE_SIZE = 10;

/** Labels for the admin page (the property tab says "Late in" / "On leave"). */
export const DAY_STATUS_LABEL: Record<TodayStatus, string> = {
  ...ATTENDANCE_STATUS_LABEL,
  NOT_MARKED: "Not marked",
};

/** Present, Absent, On Leave, Late, Out-Pass, Not marked. */
export const DAY_STATUS_ORDER = TODAY_STATUS_ORDER;

export interface AttendanceDayFilters {
  blockId: string | null;
  floorId: string | null;
  roomId: string | null;
  status: AttendanceDayRosterInput["status"];
  q: string;
}

/** The caller's attendance rights per block (block-scoped Wardens see / mark only their blocks). */
export function useAttendanceScope(propertyId: string | null) {
  const fn = useServerFn(getAttendanceScope);
  return useQuery({
    queryKey: ["attendance", "scope", propertyId],
    enabled: !!propertyId,
    staleTime: 60_000,
    queryFn: () => fn({ data: { property_id: propertyId ?? "" } }),
  });
}

export function useAttendanceDaySummary(propertyId: string | null, date: string) {
  const fn = useServerFn(getAttendanceDaySummary);
  return useQuery({
    queryKey: ["attendance", "day-summary", propertyId, date],
    enabled: !!propertyId,
    staleTime: 30_000,
    queryFn: () => fn({ data: { property_id: propertyId ?? "", date } }),
  });
}

export function useAttendanceDayRoster(
  propertyId: string | null,
  date: string,
  filters: AttendanceDayFilters,
  page: number,
  pageSize = ATTENDANCE_PAGE_SIZE,
) {
  const fn = useServerFn(getAttendanceDayRoster);
  return useQuery({
    queryKey: [
      "attendance",
      "day-roster",
      propertyId,
      date,
      filters.blockId,
      filters.floorId,
      filters.roomId,
      filters.status,
      filters.q,
      page,
      pageSize,
    ],
    enabled: !!propertyId,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    queryFn: () =>
      fn({
        data: {
          property_id: propertyId ?? "",
          date,
          block_id: filters.blockId,
          floor_id: filters.floorId,
          room_id: filters.roomId,
          status: filters.status,
          q: filters.q,
          page,
          page_size: pageSize,
        },
      }),
  });
}

/**
 * Overlays the client's approved-leave lookup (useStudentsOnApprovedLeave) on
 * roster rows, so a student on approved leave always reads On Leave and stays
 * locked even if the server's own leave lookup was unavailable.
 */
export function withApprovedLeave(
  rows: AttendanceDayRow[],
  onLeave: ReadonlySet<string> | undefined,
): AttendanceDayRow[] {
  if (!onLeave?.size) return rows;
  return rows.map((r) =>
    onLeave.has(r.id) ? { ...r, onApprovedLeave: true, status: "ON_LEAVE" } : r,
  );
}

/** The roster server fn itself, for flows that page through every row (CSV export, mark all). */
export function useAttendanceDayRosterFetcher() {
  return useServerFn(getAttendanceDayRoster);
}

export function useAttendanceWindow(propertyId: string | null, from: string, to: string) {
  const fn = useServerFn(getAttendanceWindow);
  return useQuery({
    queryKey: ["attendance", "window", propertyId, from, to],
    enabled: !!propertyId,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => fn({ data: { property_id: propertyId ?? "", from, to } }),
  });
}

export function useAttendanceAverage(propertyId: string | null) {
  const fn = useServerFn(getAttendanceAverage);
  return useQuery({
    queryKey: ["attendance", "average-30d", propertyId],
    enabled: !!propertyId,
    staleTime: 60_000,
    queryFn: () => fn({ data: { property_id: propertyId ?? "" } }),
  });
}

/* --------------------------------------------------------------- mutations */

/** Statuses a staff member may save by hand (On Leave / Out-Pass are derived). */
export type MarkableStatus = "PRESENT" | "ABSENT" | "LATE";

export interface MarkEntry {
  student_id: string;
  status: MarkableStatus;
  /** Required by bulkMarkAttendance for anything other than Present. */
  notes?: string;
  /** The row's block_id (AttendanceDayRow.writeBlockId); null keeps the existing behaviour. */
  blockId: string | null;
}

/** bulkMarkAttendance accepts at most 1000 entries per call. */
const MARK_CHUNK = 1000;

/**
 * The queries a mark / clear changes: the same two the marking roster always
 * invalidated (every "attendance" key, which covers this page's hooks, and the
 * room counts), plus the property Attendance tab and the monthly report.
 */
export function useInvalidateAttendance() {
  const qc = useQueryClient();
  return useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["attendance"] });
    void qc.invalidateQueries({ queryKey: ["attendance-room-counts"] });
    void qc.invalidateQueries({ queryKey: ["property-attendance"] });
    void qc.invalidateQueries({ queryKey: ["report-attendance"] });
  }, [qc]);
}

/**
 * Saves marks for one day through bulkMarkAttendance (DAILY session). The
 * server drops students on approved leave and Out-Pass entries; nothing is
 * applied optimistically. Resolves to how many rows were written.
 */
export function useMarkAttendance(propertyId: string | null) {
  const mark = useServerFn(bulkMarkAttendance);
  const invalidate = useInvalidateAttendance();
  return useMutation({
    mutationFn: async ({ date, entries }: { date: string; entries: MarkEntry[] }) => {
      if (!propertyId) throw new Error("Select a property first.");
      // bulkMarkAttendance takes one block_id per call, so entries are sent per block
      // (a single null group for an Admin or a property-wide Warden).
      const groups = new Map<string | null, MarkEntry[]>();
      for (const e of entries) groups.set(e.blockId, [...(groups.get(e.blockId) ?? []), e]);
      let written = 0;
      for (const [blockId, group] of groups) {
        for (let i = 0; i < group.length; i += MARK_CHUNK) {
          const res = await mark({
            data: {
              property_id: propertyId,
              ...(blockId ? { block_id: blockId } : {}),
              attendance_date: date,
              session: "DAILY",
              entries: group
                .slice(i, i + MARK_CHUNK)
                .map(({ student_id, status, notes }) => ({ student_id, status, notes })),
            },
          });
          written += res.inserted;
        }
      }
      return { written, requested: entries.length };
    },
    onSettled: invalidate,
  });
}

/** Deletes saved attendance rows (back to Not marked). RLS decides what the caller may delete. */
export function useClearAttendance() {
  const invalidate = useInvalidateAttendance();
  return useMutation({
    mutationFn: async (attendanceIds: string[]) => {
      if (attendanceIds.length === 0) return 0;
      // RLS silently skips rows the caller may not delete, so count what was removed.
      const { data, error } = await supabase
        .from("attendance")
        .delete()
        .in("id", attendanceIds)
        .select("id");
      if (error) throw new Error(error.message);
      return data?.length ?? 0;
    },
    onSettled: invalidate,
  });
}

/* ------------------------------------------------------------ date helpers */

/** "YYYY-MM-DD" shifted by whole days (calendar arithmetic, no timezone). */
export function shiftDay(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Last calendar day of a "YYYY-MM" month, as "YYYY-MM-DD". */
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y ?? 1970, m ?? 1, 0));
  return d.toISOString().slice(0, 10);
}

/** "November, 2026" for "2026-11". */
export function formatMonth(month: string) {
  const d = new Date(`${month}-01T00:00:00Z`);
  const name = d.toLocaleDateString("en-IN", { timeZone: "UTC", month: "long" });
  return `${name}, ${d.getUTCFullYear()}`;
}

export type TrendWindow = "7" | "30" | "month";
export const TREND_WINDOWS: { value: TrendWindow; label: string }[] = [
  { value: "7", label: "Last 7 Days" },
  { value: "30", label: "Last 30 Days" },
  { value: "month", label: "Whole month" },
];

/**
 * The trend card's period for a selected month: it ends today in the current
 * month, or on the month's last day for a past month; "Whole month" starts on
 * the 1st.
 */
export function trendPeriod(month: string, today: string, window: TrendWindow) {
  const end = today.slice(0, 7) === month ? today : monthEnd(month);
  if (window === "month") return { from: `${month}-01`, to: end };
  return { from: shiftDay(end, -(Number(window) - 1)), to: end };
}
