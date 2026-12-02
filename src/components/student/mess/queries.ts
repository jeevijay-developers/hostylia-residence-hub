import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { localDateInTimezone, usePropertyTimezone } from "@/lib/ops";
import { addDaysIso, minutesNowInTimezone } from "./meals";

/** Days of past menus the Meal History sheet shows. */
export const HISTORY_DAYS = 14;
/** The week query covers today..today+WEEK_AHEAD_DAYS (sheet uses today..+6, highlight +1..+7). */
export const WEEK_AHEAD_DAYS = 7;

const WEEK_SELECT =
  "id, menu_date, meal, title, notes, serve_time, mess_menu_items(item_name, display_order)";

/**
 * The property's "today" and current minute-of-day, re-evaluated every minute so
 * statuses (Served / Upcoming) and the date roll over without a reload.
 * `isLoading` is true until the property timezone resolves.
 */
export function usePropertyClock(propertyId: string | null) {
  const tzQ = usePropertyTimezone(propertyId);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return {
    // localDateInTimezone reads the wall clock itself; `now` in deps keeps it fresh.
    today: localDateInTimezone(tzQ.data),
    nowMinutes: minutesNowInTimezone(tzQ.data, now),
    isLoading: !!propertyId && tzQ.isLoading,
  };
}

/**
 * Today's published menus. Key, select and filters are shared with the Home
 * "Today's mess" tile (TodaysMessTile) — keep them identical so both screens
 * read the same cache entry.
 */
export function useTodayMenus(propertyId: string | null, today: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student-mess-menus", propertyId, today],
    enabled: !!propertyId && enabled,
    queryFn: async () => {
      if (!propertyId) return [];
      const { data, error } = await supabase
        .from("mess_menus")
        .select("*, mess_menu_items(*)")
        .eq("property_id", propertyId)
        .eq("menu_date", today)
        .eq("status", "PUBLISHED")
        .order("meal");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

/**
 * Most ratings the screen needs: today plus the HISTORY_DAYS-day Meal History, at
 * up to five meals a day, is well under this. Bounding the read (newest first)
 * keeps it small and stops PostgREST's row cap from silently dropping recent rows.
 */
const FEEDBACK_LIMIT = 200;

/** The student's recent ratings (RLS mf_student_read: self only), newest first. */
export function useMyMessFeedback(studentId: string | null) {
  return useQuery({
    queryKey: ["my-mess-feedback", studentId],
    enabled: !!studentId,
    queryFn: async () => {
      if (!studentId) return [];
      const { data, error } = await supabase
        .from("mess_feedback")
        .select("mess_menu_id, rating")
        .eq("student_id", studentId)
        .order("created_at", { ascending: false })
        .limit(FEEDBACK_LIMIT);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

/** Published menus for today..today+7 (Weekly Menu sheet + This Week's Highlight). */
export function useWeekMenus(propertyId: string | null, today: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student-mess-week", propertyId, today],
    enabled: !!propertyId && enabled,
    queryFn: async () => {
      if (!propertyId) return [];
      const { data, error } = await supabase
        .from("mess_menus")
        .select(WEEK_SELECT)
        .eq("property_id", propertyId)
        .eq("status", "PUBLISHED")
        .gte("menu_date", today)
        .lte("menu_date", addDaysIso(today, WEEK_AHEAD_DAYS))
        .order("menu_date", { ascending: true })
        .limit(100);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

/** Published menus from the last HISTORY_DAYS days (not today). Loaded when the sheet opens. */
export function useMenuHistory(propertyId: string | null, today: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student-mess-history", propertyId, today],
    enabled: !!propertyId && enabled,
    queryFn: async () => {
      if (!propertyId) return [];
      const { data, error } = await supabase
        .from("mess_menus")
        .select(WEEK_SELECT)
        .eq("property_id", propertyId)
        .eq("status", "PUBLISHED")
        .gte("menu_date", addDaysIso(today, -HISTORY_DAYS))
        .lt("menu_date", today)
        .order("menu_date", { ascending: false })
        .limit(150);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
