import { useState, type ReactNode } from "react";
import {
  CalendarCheck,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Plus,
} from "lucide-react";

import { usePageChrome } from "@/components/dashboard/PageChromeContext";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMonth } from "@/lib/attendance-day";
import { cn } from "@/lib/utils";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 2026" — the phone label of a `compactOnPhone` MonthPicker. */
function shortMonth(value: string) {
  return `${MONTHS[Number(value.slice(5, 7)) - 1] ?? ""} ${value.slice(0, 4)}`;
}

/** "November, 2026" month picker; months after `maxMonth` ("YYYY-MM") are disabled. */
export function MonthPicker({
  value,
  maxMonth,
  onChange,
  className,
  compactOnPhone = false,
}: {
  value: string;
  maxMonth: string;
  onChange: (month: string) => void;
  className?: string;
  /** Below sm: a short "Dec 2026" label without the chevron, so it can share a row. */
  compactOnPhone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(value.slice(0, 4)));
  const maxYear = Number(maxMonth.slice(0, 4));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setYear(Number(value.slice(0, 4)));
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn("h-10 gap-2 rounded-xl px-3.5", compactOnPhone && "max-sm:px-3", className)}
          aria-label={`Month: ${formatMonth(value)}`}
        >
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {compactOnPhone ? (
            <>
              <span className="tabular-nums max-sm:hidden">{formatMonth(value)}</span>
              <span className="truncate tabular-nums sm:hidden">{shortMonth(value)}</span>
            </>
          ) : (
            <span className="tabular-nums">{formatMonth(value)}</span>
          )}
          <ChevronDown
            className={cn("h-4 w-4 text-muted-foreground", compactOnPhone && "max-sm:hidden")}
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 rounded-xl p-3">
        <div className="mb-2 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => setYear((y) => y - 1)}
            aria-label="Previous year"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-sm font-semibold tabular-nums">{year}</span>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            disabled={year >= maxYear}
            onClick={() => setYear((y) => y + 1)}
            aria-label="Next year"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MONTHS.map((label, i) => {
            const m = `${year}-${String(i + 1).padStart(2, "0")}`;
            const isSelected = m === value;
            return (
              <Button
                key={m}
                variant={isSelected ? "default" : "ghost"}
                size="sm"
                className="h-9 rounded-lg"
                disabled={m > maxMonth}
                aria-pressed={isSelected}
                onClick={() => {
                  onChange(m);
                  setOpen(false);
                }}
              >
                {label}
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function AttendancePageHeader({
  month,
  maxMonth,
  onMonthChange,
  onExport,
  isExporting,
  onMarkAttendance,
  extra,
}: {
  month: string;
  maxMonth: string;
  onMonthChange: (month: string) => void;
  /** Omitted when the caller may not export (the button is hidden). */
  onExport?: () => void;
  isExporting: boolean;
  /** Omitted when the caller may not mark attendance (the button is hidden). */
  onMarkAttendance?: () => void;
  /** Extra content before the actions (e.g. the Warden's property name). */
  extra?: ReactNode;
}) {
  const { hideTitle } = usePageChrome();
  // Staff phones (hideTitle, below sm): one row — [month | export icon | Mark Attendance]
  // with the month and the primary action as the two main columns (2 : 3). With
  // only one action it is a plain two-column row. sm+ is the regular action row.
  const exportIconOnly = hideTitle && !!onMarkAttendance;
  const exportButton = onExport ? (
    <Button
      variant="outline"
      className={cn(
        "h-10 gap-2 rounded-xl",
        hideTitle && (exportIconOnly ? "max-sm:w-10 max-sm:shrink-0 max-sm:px-0" : "max-sm:flex-1"),
      )}
      onClick={onExport}
      disabled={isExporting}
      title="Download the selected day's roster (with the current filters) as CSV"
    >
      {isExporting ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-4 w-4" aria-hidden="true" />
      )}
      <span className={cn(exportIconOnly && "max-sm:sr-only")}>Export</span>
    </Button>
  ) : null;
  const markButton = onMarkAttendance ? (
    <Button
      className={cn(
        "h-10 gap-2 rounded-xl px-4 font-semibold",
        hideTitle && "max-sm:min-w-0 max-sm:flex-[3_1_0%] max-sm:gap-1.5 max-sm:px-3",
      )}
      onClick={onMarkAttendance}
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      Mark Attendance
    </Button>
  ) : null;

  // The shell's top bar shows the screen title (Warden / Accountant): keep an
  // sr-only <h1> and the actions only.
  if (hideTitle) {
    return (
      <>
        <h1 className="sr-only">Attendance</h1>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 lg:justify-end">
          {extra}
          <MonthPicker
            value={month}
            maxMonth={maxMonth}
            onChange={onMonthChange}
            compactOnPhone
            className={cn(
              "max-sm:min-w-0",
              onMarkAttendance ? "max-sm:flex-[2_1_0%]" : "max-sm:flex-1",
            )}
          />
          {exportButton}
          {markButton}
        </div>
      </>
    );
  }

  return (
    <header className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary sm:h-14 sm:w-14">
          <CalendarCheck className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
            Attendance
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Track and manage student attendance across all blocks and rooms
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        {extra}
        <MonthPicker value={month} maxMonth={maxMonth} onChange={onMonthChange} />
        {exportButton}
        {markButton}
      </div>
    </header>
  );
}
