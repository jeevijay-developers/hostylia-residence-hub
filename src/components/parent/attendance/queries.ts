import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { monthBounds } from "./attendance-format";

export type AttendanceRecord = Tables<"attendance">;

const summaryRowSchema = z.object({
  present_days: z.coerce.number(),
  absent_days: z.coerce.number(),
  late_days: z.coerce.number(),
  leave_days: z.coerce.number(),
  out_pass_days: z.coerce.number(),
  marked_days: z.coerce.number(),
  attendance_pct: z.coerce.number().nullable(),
});

export interface AttendanceMonthSummary {
  presentDays: number;
  absentDays: number;
  lateDays: number;
  leaveDays: number;
  outPassDays: number;
  markedDays: number;
  /** (Present + Late) / (Present + Late + Absent), 2dp; null when none of those were marked. */
  attendancePct: number | null;
}

/**
 * Month roll-up from `v_attendance_monthly_summary` — the single source of
 * attendance % (security_invoker, so `att_parent_read` RLS applies: a linked
 * guardian with `can_view_attendance` sees only that child's rows).
 *
 * The view groups by property/block too, so a child who moved block mid-month
 * has more than one row; they are summed here and the % recomputed with the
 * view's own formula. A single row keeps the view's value as-is.
 */
export function useAttendanceMonthSummary(studentId: string, month: string) {
  const { start } = monthBounds(month);
  return useQuery({
    queryKey: ["parent-attendance-summary", studentId, start],
    queryFn: async (): Promise<AttendanceMonthSummary | null> => {
      const { data, error } = await supabase
        .from("v_attendance_monthly_summary" as never)
        .select(
          "present_days, absent_days, late_days, leave_days, out_pass_days, marked_days, attendance_pct",
        )
        .eq("student_id", studentId)
        .eq("month", start);
      if (error) throw new Error(error.message);
      const rows = z.array(summaryRowSchema).parse(data ?? []);
      if (rows.length === 0) return null;

      const sum = (pick: (r: z.infer<typeof summaryRowSchema>) => number) =>
        rows.reduce((total, r) => total + pick(r), 0);
      const presentDays = sum((r) => r.present_days);
      const absentDays = sum((r) => r.absent_days);
      const lateDays = sum((r) => r.late_days);
      const counted = presentDays + lateDays + absentDays;
      const attendancePct =
        rows.length === 1
          ? rows[0].attendance_pct
          : counted === 0
            ? null
            : Math.round(((presentDays + lateDays) * 10000) / counted) / 100;

      return {
        presentDays,
        absentDays,
        lateDays,
        leaveDays: sum((r) => r.leave_days),
        outPassDays: sum((r) => r.out_pass_days),
        markedDays: sum((r) => r.marked_days),
        attendancePct,
      };
    },
  });
}

/**
 * Day-by-day records for one month — same select, filters and key as the
 * previous parent Monthly Attendance Report, so both share a cache entry.
 */
export function useAttendanceMonthRecords(studentId: string, month: string) {
  const { start, end } = monthBounds(month);
  return useQuery({
    queryKey: ["attendance-monthly-detail", studentId, start, end],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance")
        .select("*")
        .eq("student_id", studentId)
        .gte("attendance_date", start)
        .lte("attendance_date", end)
        .order("attendance_date", { ascending: false });
      if (error) throw error;
      return (data ?? []) as AttendanceRecord[];
    },
  });
}

/** Recent gate entry/exit events — same select, limit and key as the parent gate history list. */
export function useGateEvents(studentId: string) {
  return useQuery({
    queryKey: ["parent-gate-history", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_events")
        .select("id, direction, event_at, is_late")
        .eq("student_id", studentId)
        .order("event_at", { ascending: false })
        .limit(30);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
