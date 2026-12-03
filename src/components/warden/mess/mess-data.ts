import { useQuery } from "@tanstack/react-query";

import { addDaysIso } from "@/components/student/mess/meals";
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
