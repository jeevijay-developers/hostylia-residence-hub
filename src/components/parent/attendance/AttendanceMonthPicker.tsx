import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";
import { formatMonthLabel, formatShortMonthLabel, shiftMonth } from "./attendance-format";

const STEP_BUTTON =
  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

/**
 * Month stepper (previous / "November 2026" / next). Never steps past
 * `maxMonth` (the current month) — there is no attendance in the future.
 * `trailing` holds an extra control (the export button).
 */
export function AttendanceMonthPicker({
  month,
  maxMonth,
  onChange,
  trailing,
}: {
  month: string;
  maxMonth: string;
  onChange: (month: string) => void;
  trailing?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = formatMonthLabel(month);
  const shortLabel = formatShortMonthLabel(month);
  const isLatest = month >= maxMonth;

  return (
    <div className={cn(softCardClasses, "flex items-center gap-2 p-1.5 pr-2")}>
      <button
        type="button"
        className={STEP_BUTTON}
        onClick={() => onChange(shiftMonth(month, -1))}
        aria-label={t("parent.attendance.previousMonth")}
      >
        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      {/* Short month name below `sm` so the label is never cut off beside the
          export button at 360px; screen readers always get the full name. */}
      <p
        className="min-w-0 flex-1 whitespace-nowrap text-center text-sm font-semibold text-foreground sm:text-base"
        aria-live="polite"
      >
        <span className="sr-only">{label}</span>
        <span className="sm:hidden" aria-hidden="true">
          {shortLabel}
        </span>
        <span className="hidden sm:inline" aria-hidden="true">
          {label}
        </span>
      </p>
      <button
        type="button"
        className={STEP_BUTTON}
        onClick={() => onChange(shiftMonth(month, 1))}
        disabled={isLatest}
        aria-label={t("parent.attendance.nextMonth")}
      >
        <ChevronRight className="h-5 w-5" aria-hidden="true" />
      </button>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </div>
  );
}
