import type { ReactNode } from "react";
import { AlertCircle, CalendarPlus, CircleCheck, Users, type LucideIcon } from "lucide-react";

import thaliBanner from "@/assets/illustrations/mess-thali-banner.webp";
import { HeroBanner } from "@/components/student/ui";
import { formatMenuDate, relativeDayLabel } from "@/components/student/mess/meals";
import { MEAL_SLOTS, isMealSlot, type MenuWithChildren } from "./mess-data";

export interface MessDayHeroProps {
  date: string;
  today: string;
  menus: ReadonlyArray<MenuWithChildren> | undefined;
  isLoading: boolean;
  isError: boolean;
  /** Merged onto the banner (the screen hides it from lg, where KPI tiles replace it). */
  className?: string;
}

function HeroPill({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    // rounded-2xl (not -full) so a two-line wrap on a narrow phone still looks tidy.
    <span className="inline-flex max-w-full items-start gap-1.5 rounded-2xl bg-primary-foreground px-3 py-1 text-xs font-semibold text-primary sm:text-sm">
      <Icon className="mt-px h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

/**
 * Solid hero for the selected day: how many of the four meals are planned,
 * what is still to plan, and the served headcount once recorded — with the
 * mess thali artwork. A failed load shows "—", never "0 of 4".
 */
export function MessDayHero({
  date,
  today,
  menus,
  isLoading,
  isError,
  className,
}: MessDayHeroProps) {
  // "Today · Wed, 3 Dec"; other days just "Wed, 3 Dec" (the weekday is already in the date).
  const relative = relativeDayLabel(date, today);
  const isNear = relative === "Today" || relative === "Tomorrow" || relative === "Yesterday";
  const eyebrow = isNear ? `${relative} · ${formatMenuDate(date)}` : formatMenuDate(date);
  const total = MEAL_SLOTS.length;

  let title: ReactNode;
  let pills: ReactNode = null;
  if (isLoading) {
    title = (
      <span
        role="status"
        aria-label="Loading the day's menus"
        className="inline-block h-9 w-36 animate-pulse rounded-lg bg-current opacity-20 align-middle sm:h-10"
      />
    );
  } else if (isError || !menus) {
    title = (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Meal plan unavailable</span>
      </>
    );
    pills = <HeroPill icon={AlertCircle}>Couldn&apos;t load this day&apos;s menus</HeroPill>;
  } else {
    const planned = new Set(menus.map((m) => m.meal).filter(isMealSlot)).size;
    const pending = total - planned;
    const headcounts = menus.flatMap((m) => m.mess_headcounts?.slice(0, 1) ?? []);
    const served = headcounts.reduce((s, h) => s + (h.actual_count ?? 0), 0);
    const expected = headcounts.reduce((s, h) => s + (h.expected_count ?? 0), 0);
    const hasServed = headcounts.some((h) => h.actual_count != null);
    title = `${planned} of ${total} meals`;
    pills = (
      <div className="flex flex-wrap gap-2">
        {pending === 0 ? (
          <HeroPill icon={CircleCheck}>All meals planned</HeroPill>
        ) : (
          <HeroPill icon={CalendarPlus}>
            {pending} meal{pending === 1 ? "" : "s"} still to plan
          </HeroPill>
        )}
        {hasServed ? (
          <HeroPill icon={Users}>
            {served.toLocaleString("en-IN")} served
            {expected > 0 ? ` of ${expected.toLocaleString("en-IN")}` : ""}
          </HeroPill>
        ) : null}
      </div>
    );
  }

  return (
    <HeroBanner
      eyebrow={eyebrow}
      title={title}
      titleAs="p"
      artwork={{ src: thaliBanner, width: 960, height: 389, className: "w-[42%] sm:w-2/5" }}
      className={className}
    >
      {pills}
    </HeroBanner>
  );
}
