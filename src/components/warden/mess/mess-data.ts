import { useQuery } from "@tanstack/react-query";

import { addDaysIso, formatMenuDate, relativeDayLabel } from "@/components/student/mess/meals";
import { supabase } from "@/integrations/supabase/client";
import type { MessHeadcountRow, MessMenuItemRow, MessMenuRow } from "@/lib/ops";

/** The four meals a day is planned around (one mess_menus row per property + date + meal). */
export const MEAL_SLOTS = ["BREAKFAST", "LUNCH", "SNACKS", "DINNER"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];
/** Every meal value the form can hold (mess_menus.meal check constraint, incl. OTHER). */
export type MealValue = MealSlot | "OTHER";

export function isMealSlot(meal: string): meal is MealSlot {
  return (MEAL_SLOTS as ReadonlyArray<string>).includes(meal);
}

export function toMealValue(meal: string): MealValue {
  return isMealSlot(meal) ? meal : "OTHER";
}

export type MenuWithChildren = MessMenuRow & {
  mess_menu_items?: MessMenuItemRow[];
  mess_headcounts?: MessHeadcountRow[];
};

export interface FeedbackRow {
  mess_menu_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  student_id: string;
  students: { full_name: string } | null;
}

export const DUPLICATE_MENU_MESSAGE =
  "A menu for this meal already exists on this date. Edit the existing one instead.";

export const LOCKED_BY_FEEDBACK_MESSAGE =
  "Students have already rated this menu, so it can no longer be edited.";

/** Item names in display order, one per line (the form's textarea format). */
export function itemsToText(items: ReadonlyArray<MessMenuItemRow> | undefined): string {
  return [...(items ?? [])]
    .sort((a, b) => a.display_order - b.display_order)
    .map((i) => i.item_name)
    .join("\n");
}

/** The textarea's non-empty, trimmed lines. */
export function parseItems(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Monday of the week containing `iso` ("YYYY-MM-DD", pure calendar math). */
export function weekStartIso(iso: string): string {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  const day = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  // getUTCDay: 0 = Sunday … 6 = Saturday → days since Monday.
  return addDaysIso(iso, -((day + 6) % 7));
}

/** Average rating to one decimal ("4.2"), or null with no feedback. */
export function averageRating(feedback: ReadonlyArray<FeedbackRow>): string | null {
  if (feedback.length === 0) return null;
  return (feedback.reduce((s, f) => s + f.rating, 0) / feedback.length).toFixed(1);
}

/**
 * How many of the four standard meals are planned on each day of a week
 * (date -> 0..4). Prefixed "mess-menus" so every menu mutation's
 * `invalidateQueries({ queryKey: ["mess-menus"] })` refreshes it too.
 */
export function useMessWeekCoverage(propertyId: string | null, weekStart: string) {
  const weekEnd = addDaysIso(weekStart, 6);
  return useQuery({
    queryKey: ["mess-menus", "week-coverage", propertyId, weekStart],
    enabled: !!propertyId,
    queryFn: async (): Promise<Map<string, number>> => {
      if (!propertyId) return new Map();
      const { data, error } = await supabase
        .from("mess_menus")
        .select("menu_date, meal")
        .eq("property_id", propertyId)
        .gte("menu_date", weekStart)
        .lte("menu_date", weekEnd);
      if (error) throw error;
      const byDate = new Map<string, Set<string>>();
      for (const row of data ?? []) {
        if (!isMealSlot(row.meal)) continue;
        const set = byDate.get(row.menu_date) ?? new Set<string>();
        set.add(row.meal);
        byDate.set(row.menu_date, set);
      }
      return new Map([...byDate].map(([date, meals]) => [date, meals.size]));
    },
  });
}

const utcFmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-IN", { ...opts, timeZone: "UTC" });
const RANGE_DAY = utcFmt({ day: "numeric" });
const RANGE_DAY_MONTH = utcFmt({ day: "numeric", month: "short" });
const RANGE_DAY_MONTH_YEAR = utcFmt({ day: "numeric", month: "short", year: "numeric" });

function isoToUtcDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

/** "1 – 7 Dec 2026" / "29 Dec 2026 – 4 Jan 2027" for the week starting `start`. */
export function weekRangeLabel(start: string): string {
  const end = addDaysIso(start, 6);
  const s = isoToUtcDate(start);
  const e = isoToUtcDate(end);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const sameMonth = sameYear && start.slice(5, 7) === end.slice(5, 7);
  if (sameMonth) return `${RANGE_DAY.format(s)} – ${RANGE_DAY_MONTH_YEAR.format(e)}`;
  if (sameYear) return `${RANGE_DAY_MONTH.format(s)} – ${RANGE_DAY_MONTH_YEAR.format(e)}`;
  return `${RANGE_DAY_MONTH_YEAR.format(s)} – ${RANGE_DAY_MONTH_YEAR.format(e)}`;
}

/** "Today · Sat, 5 Dec"; other days just "Sat, 5 Dec" (the day hero's wording). */
export function dayLabel(date: string, today: string): string {
  const relative = relativeDayLabel(date, today);
  const isNear = relative === "Today" || relative === "Tomorrow" || relative === "Yesterday";
  return isNear ? `${relative} · ${formatMenuDate(date)}` : formatMenuDate(date);
}
