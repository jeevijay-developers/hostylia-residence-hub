import { CalendarClock, Star } from "lucide-react";

import thaliBanner from "@/assets/illustrations/mess-thali-banner.webp";
import { SectionTitle, TonePill, softCardClasses } from "@/components/student/ui";
import { formatServeTime } from "@/lib/ops";
import { cn } from "@/lib/utils";
import {
  formatMenuDate,
  mealPresentation,
  menuItemNames,
  menuTitle,
  weekdayName,
  type MessMenuLike,
} from "./meals";

export interface WeeklyHighlightCardProps {
  menu: MessMenuLike;
  className?: string;
}

/**
 * "This Week's Highlight": the next published menu in the coming 7 days that the
 * warden gave a title (the closest thing to a "special" the data has). The caller
 * hides this card entirely when there is none.
 */
export function WeeklyHighlightCard({ menu, className }: WeeklyHighlightCardProps) {
  const title = menuTitle(menu) ?? mealPresentation(menu.meal).label;
  const notes = menu.notes?.trim();
  const items = menuItemNames(menu);
  const meal = mealPresentation(menu.meal).label;
  const text = notes || (items.length > 0 ? items.join(", ") : null);

  return (
    <section
      aria-labelledby="mess-highlight-heading"
      className={cn(softCardClasses, "flex flex-col p-4 sm:p-5", className)}
    >
      <SectionTitle id="mess-highlight-heading" title="This Week's Highlight" className="mb-3" />
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-success/20 bg-success/5 p-4">
        {/* The pill spans the full panel (above the artwork row) so long weekday
            names ("Wednesday Special") never truncate on narrow columns. */}
        <TonePill tone="warning" icon={Star} className="self-start">
          {weekdayName(menu.menu_date)} Special
        </TonePill>
        <div className="flex flex-1 gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="mt-2 break-words font-display text-lg font-bold capitalize leading-snug text-foreground">
              {title}
            </h3>
            {text ? (
              <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{text}</p>
            ) : null}
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {meal} · {formatMenuDate(menu.menu_date)}
                {menu.serve_time ? ` · ${formatServeTime(menu.serve_time)}` : ""}
              </span>
            </p>
          </div>
          {/* Decorative thali, in flow (so it never sits under the text) and bled to the
            panel's bottom-right edge by negative margins, like the hero artwork. */}
          <img
            src={thaliBanner}
            alt=""
            aria-hidden="true"
            width={960}
            height={389}
            decoding="async"
            loading="lazy"
            draggable={false}
            className="pointer-events-none -mb-4 -mr-4 mt-2 h-auto w-24 shrink-0 select-none self-end object-contain object-right-bottom sm:w-32"
          />
        </div>
      </div>
    </section>
  );
}
