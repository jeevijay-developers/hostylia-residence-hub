import { CalendarCheck, CalendarRange, Star, Users } from "lucide-react";

import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import {
  MEAL_SLOTS,
  averageRating,
  dayLabel,
  isMealSlot,
  weekStartIso,
  type FeedbackRow,
  weekRangeLabel,
  type MenuWithChildren,
} from "./mess-data";

interface QueryState {
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export interface MessKpiRowProps {
  date: string;
  today: string;
  menus: ReadonlyArray<MenuWithChildren> | undefined;
  menusState: QueryState;
  /** date -> standard meals planned (0..4) for the selected day's week. */
  coverage: ReadonlyMap<string, number> | undefined;
  coverageState: QueryState;
  feedback: ReadonlyArray<FeedbackRow> | undefined;
  feedbackState: QueryState;
}

/**
 * lg+ only: the selected day's numbers as reference KPI tiles (replacing the
 * phone hero) — meals planned that day, meals planned that week, the recorded
 * headcount and the average rating. Every figure comes from the screen's own
 * queries (menus, week coverage, feedback); nothing is fetched here.
 */
export function MessKpiRow({
  date,
  today,
  menus,
  menusState,
  coverage,
  coverageState,
  feedback,
  feedbackState,
}: MessKpiRowProps) {
  const total = MEAL_SLOTS.length;
  const planned = new Set((menus ?? []).map((m) => m.meal).filter(isMealSlot)).size;
  const weekStart = weekStartIso(date);
  const weekPlanned = [...(coverage?.values() ?? [])].reduce((s, n) => s + n, 0);
  const headcounts = (menus ?? []).flatMap((m) => m.mess_headcounts?.slice(0, 1) ?? []);
  const hasServed = headcounts.some((h) => h.actual_count != null);
  const served = headcounts.reduce((s, h) => s + (h.actual_count ?? 0), 0);
  const expected = headcounts.reduce((s, h) => s + (h.expected_count ?? 0), 0);
  const ratings = feedback ?? [];
  const avg = averageRating(ratings);
  const menusFailed = !menusState.isLoading && (menusState.isError || !menus);

  return (
    <div className="hidden gap-4 lg:grid lg:grid-cols-2 2xl:grid-cols-4">
      <FinanceKpiTile
        icon={CalendarCheck}
        label="Meals planned"
        value={`${planned} of ${total}`}
        caption={dayLabel(date, today)}
        isLoading={menusState.isLoading}
        isError={menusFailed}
        onRetry={menusState.onRetry}
      />
      <FinanceKpiTile
        icon={CalendarRange}
        label="Planned this week"
        value={`${weekPlanned} of ${total * 7}`}
        caption={weekRangeLabel(weekStart)}
        isLoading={coverageState.isLoading}
        isError={coverageState.isError}
        onRetry={coverageState.onRetry}
      />
      <FinanceKpiTile
        icon={Users}
        label="Served"
        value={hasServed ? served.toLocaleString("en-IN") : "—"}
        caption={
          hasServed
            ? expected > 0
              ? `of ${expected.toLocaleString("en-IN")} expected`
              : "Recorded headcount"
            : "Headcount not recorded yet"
        }
        isLoading={menusState.isLoading}
        isError={menusFailed}
        onRetry={menusState.onRetry}
      />
      <FinanceKpiTile
        icon={Star}
        label="Average rating"
        value={avg ? `${avg} / 5` : "—"}
        caption={
          avg
            ? `${ratings.length.toLocaleString("en-IN")} rating${ratings.length === 1 ? "" : "s"}`
            : "No ratings yet"
        }
        isLoading={menusState.isLoading || feedbackState.isLoading}
        isError={feedbackState.isError}
        onRetry={feedbackState.onRetry}
      />
    </div>
  );
}
