import type { ReactNode } from "react";
import { AlertCircle, RotateCw } from "lucide-react";

import { SectionTitle, softCardClasses, toneTextClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatServeTime } from "@/lib/ops";
import { cn } from "@/lib/utils";
import { mealPresentation, type MessMenuLike, type ScheduledMeal } from "./meals";

export interface MealTimingsCardProps {
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  className?: string;
}

/**
 * Today's serve times. mess_menus.serve_time is a single time (no end), so each
 * row shows exactly that — never an invented "7:30 – 9:30" range.
 */
export function MealTimingsCard({
  schedule,
  isLoading,
  isError,
  onRetry,
  className,
}: MealTimingsCardProps) {
  let body: ReactNode;
  if (isLoading) {
    body = (
      <ul className="space-y-3" aria-busy="true" aria-label="Loading meal timings">
        {Array.from({ length: 4 }).map((_, i) => (
          <li key={i}>
            <Skeleton className="h-6 w-full rounded-md" />
          </li>
        ))}
      </ul>
    );
  } else if (isError) {
    body = (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
        <p className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
          Couldn&apos;t load meal timings.
        </p>
        <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  } else if (schedule.length === 0) {
    body = <p className="text-sm text-muted-foreground">No meals published for today.</p>;
  } else {
    body = (
      <ul className="divide-y divide-border">
        {schedule.map(({ menu }) => {
          const { icon: Icon, label, tone } = mealPresentation(menu.meal);
          return (
            <li key={menu.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
              <Icon className={cn("h-5 w-5 shrink-0", toneTextClasses[tone])} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                {label}
              </span>
              <span className="shrink-0 text-sm text-muted-foreground">
                {menu.serve_time ? (
                  <time dateTime={menu.serve_time.slice(0, 5)}>
                    {formatServeTime(menu.serve_time)}
                  </time>
                ) : (
                  "Time not set"
                )}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      aria-labelledby="mess-timings-heading"
      className={cn(softCardClasses, "p-4 sm:p-5", className)}
    >
      <SectionTitle id="mess-timings-heading" title="Meal Timings" className="mb-3" />
      {body}
    </section>
  );
}
