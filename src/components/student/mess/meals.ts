import {
  ConciergeBell,
  Coffee,
  Cookie,
  Frown,
  Laugh,
  Meh,
  Smile,
  Utensils,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";

/** The columns the student mess screens read from a mess_menus row (+ its items). */
export interface MessMenuItemLike {
  item_name: string;
  display_order: number;
}

export interface MessMenuLike {
  id: string;
  menu_date: string;
  meal: string;
  title: string | null;
  notes: string | null;
  serve_time: string | null;
  mess_menu_items?: ReadonlyArray<MessMenuItemLike> | null;
}

/** mess_menus.meal check constraint values, in the order a day is served. */
export const MEAL_ORDER = ["BREAKFAST", "LUNCH", "SNACKS", "DINNER", "OTHER"] as const;

interface MealPresentation {
  label: string;
  icon: LucideIcon;
  tone: StudentTone;
}

const MEALS: Record<(typeof MEAL_ORDER)[number], MealPresentation> = {
  BREAKFAST: { label: "Breakfast", icon: Coffee, tone: "warning" },
  LUNCH: { label: "Lunch", icon: ConciergeBell, tone: "success" },
  SNACKS: { label: "Evening Snacks", icon: Cookie, tone: "violet" },
  DINNER: { label: "Dinner", icon: Utensils, tone: "info" },
  OTHER: { label: "Other meal", icon: UtensilsCrossed, tone: "muted" },
};

function isKnownMeal(meal: string): meal is (typeof MEAL_ORDER)[number] {
  return (MEAL_ORDER as ReadonlyArray<string>).includes(meal);
}

export function mealPresentation(meal: string): MealPresentation {
  return isKnownMeal(meal) ? MEALS[meal] : MEALS.OTHER;
}

function mealRank(meal: string): number {
  const i = (MEAL_ORDER as ReadonlyArray<string>).indexOf(meal);
  return i === -1 ? MEAL_ORDER.length : i;
}

/** "HH:MM[:SS]" -> minutes after midnight, or null when unset/unparseable. */
export function serveMinutes(t: string | null | undefined): number | null {
  if (!t) return null;
  const [h, m] = t.split(":");
  const hours = Number.parseInt(h ?? "", 10);
  const minutes = Number.parseInt(m ?? "0", 10);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
  return hours * 60 + minutes;
}

/**
 * Earliest plausible start (minutes after midnight) of each meal, used ONLY to
 * decide when a meal with no serve_time may be rated, so a student can't rate
 * dinner at breakfast time. Deliberately early-ish; never shown as a time.
 */
const EARLIEST_SERVE_MINUTES: Partial<Record<(typeof MEAL_ORDER)[number], number>> = {
  BREAKFAST: 7 * 60,
  LUNCH: 12 * 60,
  SNACKS: 16 * 60,
  DINNER: 19 * 60,
};

/** See EARLIEST_SERVE_MINUTES; null for OTHER / unknown meals. */
export function earliestServeMinutes(meal: string): number | null {
  return isKnownMeal(meal) ? (EARLIEST_SERVE_MINUTES[meal] ?? null) : null;
}

/** Day order (meal order, then serve time), then date. Returns a new array. */
export function sortMenus<T extends MessMenuLike>(menus: ReadonlyArray<T>): T[] {
  return [...menus].sort(
    (a, b) =>
      a.menu_date.localeCompare(b.menu_date) ||
      mealRank(a.meal) - mealRank(b.meal) ||
      (serveMinutes(a.serve_time) ?? 0) - (serveMinutes(b.serve_time) ?? 0),
  );
}

/** Item names in display_order. */
export function menuItemNames(menu: MessMenuLike): string[] {
  return [...(menu.mess_menu_items ?? [])]
    .sort((a, b) => a.display_order - b.display_order)
    .map((i) => i.item_name.trim())
    .filter(Boolean);
}

export function menuTitle(menu: MessMenuLike): string | null {
  const t = menu.title?.trim();
  return t ? t : null;
}

/** Minutes after midnight right now in the property's timezone (falls back to IST). */
export function minutesNowInTimezone(timeZone: string | null | undefined, now: Date): number {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return (h % 24) * 60 + m;
  };
  try {
    return read(timeZone || "Asia/Kolkata");
  } catch {
    return read("Asia/Kolkata");
  }
}

/** Adds whole days to a "YYYY-MM-DD" calendar date (pure date math, no timezone drift). */
export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
}

function isoToUtcDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

/** "Wed, 2 Dec" for a calendar date. */
export function formatMenuDate(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(isoToUtcDate(iso));
}

/** "Sunday" for a calendar date. */
export function weekdayName(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { weekday: "long", timeZone: "UTC" }).format(
    isoToUtcDate(iso),
  );
}

/** "Today" / "Tomorrow" / "Yesterday" / "Friday" heading for a day group. */
export function relativeDayLabel(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDaysIso(today, 1)) return "Tomorrow";
  if (iso === addDaysIso(today, -1)) return "Yesterday";
  return weekdayName(iso);
}

/** Groups (already sorted) menus by menu_date, keeping order. */
export function groupByDate<T extends MessMenuLike>(
  menus: ReadonlyArray<T>,
): Array<{ date: string; menus: T[] }> {
  const groups: Array<{ date: string; menus: T[] }> = [];
  for (const m of menus) {
    const last = groups[groups.length - 1];
    if (last && last.date === m.menu_date) last.menus.push(m);
    else groups.push({ date: m.menu_date, menus: [m] });
  }
  return groups;
}

export type MealStatus = "served" | "upcoming" | "later" | "unscheduled";

export interface ScheduledMeal<T extends MessMenuLike> {
  menu: T;
  status: MealStatus;
  minutes: number | null;
}

/**
 * Today's meals (in meal order) with a status from serve_time vs the property's
 * current time: "served" once its serve_time has passed, "upcoming" for the next
 * one still to come, "later" for the rest, "unscheduled" when no time is set.
 * serve_time is a single time (no end), so "served" means "serving has started".
 */
export function scheduleToday<T extends MessMenuLike>(
  menus: ReadonlyArray<T>,
  nowMinutes: number,
): ScheduledMeal<T>[] {
  const sorted = sortMenus(menus);
  const nextMinutes = sorted
    .map((m) => serveMinutes(m.serve_time))
    .filter((v): v is number => v !== null && v > nowMinutes)
    .reduce<number | null>((min, v) => (min === null || v < min ? v : min), null);
  let upcomingAssigned = false;
  return sorted.map((menu) => {
    const minutes = serveMinutes(menu.serve_time);
    let status: MealStatus;
    if (minutes === null) status = "unscheduled";
    else if (minutes <= nowMinutes) status = "served";
    else if (!upcomingAssigned && minutes === nextMinutes) {
      status = "upcoming";
      upcomingAssigned = true;
    } else status = "later";
    return { menu, status, minutes };
  });
}

/**
 * Feedback options. mess_feedback.rating is 1..5; the four faces map to
 * Great = 5, Good = 4, Average = 3, Poor = 1 (2 is not offered — "Poor" is the
 * clear negative signal the warden's feedback view should surface).
 */
export const RATING_OPTIONS: ReadonlyArray<{ rating: number; label: string; icon: LucideIcon }> = [
  { rating: 5, label: "Great", icon: Laugh },
  { rating: 4, label: "Good", icon: Smile },
  { rating: 3, label: "Average", icon: Meh },
  { rating: 1, label: "Poor", icon: Frown },
];

/** Face + word for a stored rating (1..5), so 2 (from older star ratings) still reads sensibly. */
export function ratingPresentation(rating: number): { label: string; icon: LucideIcon } {
  if (rating >= 5) return { label: "Great", icon: Laugh };
  if (rating === 4) return { label: "Good", icon: Smile };
  if (rating === 3) return { label: "Average", icon: Meh };
  return { label: "Poor", icon: Frown };
}
