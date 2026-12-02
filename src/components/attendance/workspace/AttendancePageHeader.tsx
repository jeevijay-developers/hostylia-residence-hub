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

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMonth } from "@/lib/attendance-day";
import { cn } from "@/lib/utils";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "November, 2026" month picker; months after `maxMonth` ("YYYY-MM") are disabled. */
export function MonthPicker({
  value,
  maxMonth,
  onChange,
  className,
}: {
  value: string;
  maxMonth: string;
  onChange: (month: string) => void;
  className?: string;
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
          className={cn("h-10 gap-2 rounded-xl px-3.5", className)}
          aria-label={`Month: ${formatMonth(value)}`}
        >
          <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span className="tabular-nums">{formatMonth(value)}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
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
        {onExport ? (
          <Button
            variant="outline"
            className="h-10 gap-2 rounded-xl"
            onClick={onExport}
            disabled={isExporting}
            title="Download the selected day's roster (with the current filters) as CSV"
          >
            {isExporting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            Export
          </Button>
        ) : null}
        {onMarkAttendance ? (
          <Button className="h-10 gap-2 rounded-xl px-4 font-semibold" onClick={onMarkAttendance}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Mark Attendance
          </Button>
        ) : null}
      </div>
    </header>
  );
}
