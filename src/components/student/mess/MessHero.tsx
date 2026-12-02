import type { ReactNode } from "react";
import { AlertCircle, CalendarX, CircleCheck, Clock, type LucideIcon } from "lucide-react";

import thaliBanner from "@/assets/illustrations/mess-thali-banner.webp";
import { HeroBanner } from "@/components/student/ui";
import { formatServeTime } from "@/lib/ops";
import { mealPresentation, type MessMenuLike, type ScheduledMeal } from "./meals";

export interface MessHeroProps {
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>;
  isLoading: boolean;
  isError: boolean;
}

/** One-line state of today's meals for the hero pill (icon + text, never colour alone). */
function summarise(schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>): {
  icon: LucideIcon;
  text: string;
} {
  if (schedule.length === 0) return { icon: CalendarX, text: "No menu published today" };
  const lastServed = [...schedule].reverse().find((s) => s.status === "served");
  const next = schedule.find((s) => s.status === "upcoming");
  const hasUnscheduled = schedule.some((s) => s.status === "unscheduled");
  const label = (s: ScheduledMeal<MessMenuLike>) => mealPresentation(s.menu.meal).label;

  if (lastServed && next) {
    return { icon: Clock, text: `${label(lastServed)} served · ${label(next)} next` };
  }
  if (next) {
    return { icon: Clock, text: `${label(next)} at ${formatServeTime(next.menu.serve_time)}` };
  }
  if (lastServed && !hasUnscheduled) return { icon: CircleCheck, text: "All meals served" };
  if (lastServed) return { icon: CircleCheck, text: `${label(lastServed)} served` };
  return { icon: Clock, text: "Meal timings not set" };
}

/** Solid primary hero: today's published meal count + a served/next summary, thali art. */
export function MessHero({ schedule, isLoading, isError }: MessHeroProps) {
  const count = schedule.length;
  let title: ReactNode;
  let pill: { icon: LucideIcon; text: string } | null = null;

  if (isLoading) {
    title = (
      <span
        role="status"
        aria-label="Loading today's meals"
        className="inline-block h-9 w-32 animate-pulse rounded-lg bg-current opacity-20 align-middle sm:h-10"
      />
    );
  } else if (isError) {
    // Never show "0 meals" for a failed load.
    title = (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">Meals unavailable</span>
      </>
    );
    pill = { icon: AlertCircle, text: "Couldn't load today's menu" };
  } else {
    title = `${count} meal${count === 1 ? "" : "s"}`;
    pill = summarise(schedule);
  }

  const PillIcon = pill?.icon ?? Clock;

  return (
    <HeroBanner
      eyebrow="Meals available today"
      title={title}
      titleAs="p"
      // Slightly narrower than the kit default on phones so "N meals" and the pill
      // keep ~150px at 360px wide; half the card from sm like the other heroes.
      artwork={{ src: thaliBanner, width: 960, height: 389, className: "w-[45%] sm:w-1/2" }}
    >
      {pill ? (
        // rounded-2xl (not -full) so a two-line wrap on narrow phones still looks tidy.
        <span className="inline-flex max-w-full items-start gap-1.5 rounded-2xl bg-primary-foreground px-3 py-1 text-xs font-semibold text-primary sm:text-sm">
          <PillIcon className="mt-px h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
          <span className="min-w-0">{pill.text}</span>
        </span>
      ) : null}
    </HeroBanner>
  );
}
