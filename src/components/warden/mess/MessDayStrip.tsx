import { CalendarSearch, ChevronLeft, ChevronRight } from "lucide-react";

import { softCardClasses } from "@/components/student/ui";
import { addDaysIso } from "@/components/student/mess/meals";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MEAL_SLOTS, weekStartIso } from "./mess-data";

export interface MessDayStripProps {
  /** Selected day ("YYYY-MM-DD"). */
  value: string;
  /** Today in the property's timezone. */
  today: string;
  onChange: (date: string) => void;
  /** date -> standard meals planned (0..4); undefined while loading or on error. */
  coverage: ReadonlyMap<string, number> | undefined;
}

function isoToUtc(iso: string): Date {
  const [y, m, d] = iso.split("-").map((p) => Number.parseInt(p, 10));
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

const fmt = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-IN", { ...opts, timeZone: "UTC" });
const WEEKDAY = fmt({ weekday: "short" });
const DAY = fmt({ day: "numeric" });
const DAY_MONTH = fmt({ day: "numeric", month: "short" });
const DAY_MONTH_YEAR = fmt({ day: "numeric", month: "short", year: "numeric" });
const FULL = fmt({ weekday: "long", day: "numeric", month: "long" });

/** "1 – 7 Dec 2026" / "29 Dec 2026 – 4 Jan 2027". */
function weekRangeLabel(start: string): string {
  const end = addDaysIso(start, 6);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const sameMonth = sameYear && start.slice(5, 7) === end.slice(5, 7);
  if (sameMonth) return `${DAY.format(isoToUtc(start))} – ${DAY_MONTH_YEAR.format(isoToUtc(end))}`;
  if (sameYear) {
    return `${DAY_MONTH.format(isoToUtc(start))} – ${DAY_MONTH_YEAR.format(isoToUtc(end))}`;
  }
  return `${DAY_MONTH_YEAR.format(isoToUtc(start))} – ${DAY_MONTH_YEAR.format(isoToUtc(end))}`;
}

/**
 * Week planner strip: a Monday–Sunday row of day chips (each showing how many
 * of the four meals are planned), previous / next week, "Today", and a native
 * date picker to jump anywhere. Every control is at least 40px tall.
 */
export function MessDayStrip({ value, today, onChange, coverage }: MessDayStripProps) {
  const start = weekStartIso(value);
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(start, i));
  const total = MEAL_SLOTS.length;

  return (
    <section
      aria-label="Choose a day to plan"
      className={cn(softCardClasses, "space-y-3 p-3 sm:p-4")}
    >
      {/* Phones: the week label gets its own first line so the month / year is never cut off
          by the controls (the day chips only show weekday + day number). sm+: one row. */}
      <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
        {/* Native date input stretched (invisibly) over the icon: tapping anywhere opens the picker. */}
        <label className="relative grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-xl border border-border/70 text-muted-foreground transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-accent hover:text-foreground">
          <CalendarSearch className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">Jump to a date</span>
          <input
            type="date"
            value={value}
            onChange={(e) => {
              if (e.target.value) onChange(e.target.value);
            }}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer"
          />
        </label>
        <p
          className="order-first min-w-0 basis-full px-1 text-sm font-semibold text-foreground sm:order-none sm:flex-1 sm:basis-auto sm:truncate"
          aria-live="polite"
        >
          {weekRangeLabel(start)}
        </p>
        {value !== today ? (
          <Button
            type="button"
            variant="outline"
            className="ml-auto h-10 shrink-0 rounded-xl px-3 sm:ml-0"
            onClick={() => onChange(today)}
          >
            Today
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("h-10 w-10 shrink-0 rounded-xl", value === today && "ml-auto sm:ml-0")}
          aria-label="Previous week"
          onClick={() => onChange(addDaysIso(value, -7))}
        >
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 rounded-xl"
          aria-label="Next week"
          onClick={() => onChange(addDaysIso(value, 7))}
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      <ol className="grid grid-cols-7 gap-1 sm:gap-2">
        {days.map((day) => {
          const isSelected = day === value;
          const isToday = day === today;
          const planned = coverage?.get(day) ?? 0;
          const isComplete = coverage !== undefined && planned >= total;
          const date = isoToUtc(day);
          return (
            <li key={day}>
              <button
                type="button"
                onClick={() => onChange(day)}
                aria-pressed={isSelected}
                aria-label={`${FULL.format(date)}${isToday ? ", today" : ""}${
                  coverage ? `, ${planned} of ${total} meals planned` : ""
                }`}
                className={cn(
                  "flex min-h-[4.25rem] w-full flex-col items-center justify-center gap-0.5 rounded-xl border px-0.5 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : isToday
                      ? "border-primary/40 bg-primary/5 text-foreground hover:bg-primary/10"
                      : "border-border/70 bg-card text-foreground hover:bg-accent",
                )}
              >
                <span
                  className={cn(
                    "text-[11px] font-medium uppercase tracking-wide sm:text-xs",
                    isSelected ? "opacity-90" : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                >
                  {WEEKDAY.format(date)}
                </span>
                <span
                  className="font-display text-base font-bold leading-none sm:text-lg"
                  aria-hidden="true"
                >
                  {DAY.format(date)}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "text-[10px] font-semibold tabular-nums sm:text-[11px]",
                    isSelected
                      ? "opacity-90"
                      : isComplete
                        ? "text-success"
                        : planned > 0
                          ? "text-warning"
                          : "text-muted-foreground",
                  )}
                >
                  {coverage ? `${planned}/${total}` : "·"}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
