import { forwardRef, type ReactNode } from "react";
import {
  AlertCircle,
  CalendarClock,
  CircleCheck,
  Clock,
  Hourglass,
  RotateCw,
  Star,
  UtensilsCrossed,
} from "lucide-react";

import {
  IconTile,
  SectionTitle,
  TonePill,
  softCardClasses,
  toneSurfaceClasses,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatServeTime } from "@/lib/ops";
import { cn } from "@/lib/utils";
import {
  mealPresentation,
  menuItemNames,
  menuTitle,
  type MealStatus,
  type MessMenuLike,
  type ScheduledMeal,
} from "./meals";

export interface TodaysMenuCardProps {
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  /** mess_menu_id -> the student's rating (absent when not rated or ratings failed to load). */
  ratings: ReadonlyMap<string, number>;
}

/** "Today's Menu": one tinted row per published meal with time, items and status. */
export const TodaysMenuCard = forwardRef<HTMLElement, TodaysMenuCardProps>(function TodaysMenuCard(
  { schedule, isLoading, isError, onRetry, ratings },
  ref,
) {
  let body: ReactNode;
  if (isLoading) {
    body = (
      <ul className="space-y-3" aria-busy="true" aria-label="Loading today's menu">
        {Array.from({ length: 3 }).map((_, i) => (
          <li key={i}>
            <Skeleton className="h-[76px] w-full rounded-2xl" />
          </li>
        ))}
      </ul>
    );
  } else if (isError) {
    body = (
      <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center text-sm">
        <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="text-muted-foreground">We couldn&apos;t load today&apos;s menu.</p>
        <Button type="button" variant="outline" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  } else if (schedule.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
        <UtensilsCrossed className="h-6 w-6 text-primary" aria-hidden="true" />
        <p className="font-medium text-foreground">No menu published for today yet.</p>
        <p>Check back later, or open the Weekly Menu for the coming days.</p>
      </div>
    );
  } else {
    body = (
      <ul className="space-y-3">
        {schedule.map((s) => (
          <MealRow key={s.menu.id} meal={s} rating={ratings.get(s.menu.id)} />
        ))}
      </ul>
    );
  }

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="mess-today-heading"
      className={cn(softCardClasses, "scroll-mt-20 p-4 outline-none sm:p-5 lg:scroll-mt-4")}
    >
      <SectionTitle
        id="mess-today-heading"
        title="Today's Menu"
        hasAccent={false}
        className="mb-3"
      />
      {body}
    </section>
  );
});

const STATUS_PILL: Partial<
  Record<MealStatus, { label: string; tone: "success" | "warning" | "muted"; icon: typeof Clock }>
> = {
  served: { label: "Served", tone: "success", icon: CircleCheck },
  upcoming: { label: "Upcoming", tone: "warning", icon: Clock },
  later: { label: "Later", tone: "muted", icon: Hourglass },
};

function MealBadges({ status, rating }: { status: MealStatus; rating: number | undefined }) {
  const pill = STATUS_PILL[status];
  if (!pill && rating === undefined) return null;
  return (
    <>
      {pill ? (
        <TonePill tone={pill.tone} icon={pill.icon}>
          {pill.label}
        </TonePill>
      ) : null}
      {rating !== undefined ? (
        <TonePill tone="warning" icon={Star}>
          <span className="sr-only">Your rating: </span>
          {rating}/5
        </TonePill>
      ) : null}
    </>
  );
}

function MealRow({
  meal: { menu, status },
  rating,
}: {
  meal: ScheduledMeal<MessMenuLike>;
  rating: number | undefined;
}) {
  const p = mealPresentation(menu.meal);
  const title = menuTitle(menu);
  const items = menuItemNames(menu);
  const hasBadges = !!STATUS_PILL[status] || rating !== undefined;

  return (
    <li
      className={cn(
        "flex gap-3 rounded-2xl border p-3 sm:items-center",
        toneSurfaceClasses[p.tone],
      )}
    >
      <IconTile icon={p.icon} tone={p.tone} size="md" className="sm:h-14 sm:w-14" />

      <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-center sm:gap-4">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display text-base font-bold leading-snug text-foreground">
              {p.label}
            </h3>
            {/* Phones: badges sit beside the name; sm+: in the right-hand column. */}
            {hasBadges ? (
              <div className="flex shrink-0 flex-wrap justify-end gap-1 sm:hidden">
                <MealBadges status={status} rating={rating} />
              </div>
            ) : null}
          </div>
          {title ? (
            <p className="truncate text-xs font-medium text-muted-foreground">{title}</p>
          ) : null}
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground sm:text-sm">
            <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {menu.serve_time ? (
              <time dateTime={menu.serve_time.slice(0, 5)}>{formatServeTime(menu.serve_time)}</time>
            ) : (
              "Time not set"
            )}
          </p>
        </div>

        <div className="mt-2 flex items-start justify-between gap-3 sm:mt-0 sm:min-h-10 sm:items-center sm:border-l sm:border-border sm:pl-4">
          <p className="min-w-0 text-sm text-foreground">
            {items.length > 0 ? (
              <>
                <span className="sr-only">Items: </span>
                {items.join(", ")}
              </>
            ) : (
              <span className="text-muted-foreground">Items not listed</span>
            )}
          </p>
          {hasBadges ? (
            <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
              <MealBadges status={status} rating={rating} />
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}
