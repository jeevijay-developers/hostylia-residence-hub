import { Link } from "@tanstack/react-router";
import { Bed, Check, Clock, Ellipsis, Eraser, Lock, UserRound, X } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AttendanceDayStatusPill,
  StudentAvatar,
} from "@/components/attendance/workspace/AttendanceDayUi";
import type { AttendanceDayRow } from "@/lib/attendance-day";
import { attendanceStudentLink, type AttendanceArea } from "@/lib/attendance-access";
import { formatClock } from "@/lib/property-attendance";
import { cn } from "@/lib/utils";

export interface MobileRosterRowState {
  /** Approved leave / Out-Pass: set by other records, never by hand. */
  isLocked: boolean;
  /** Why the caller can't write this row (permission / block scope), if so. */
  blockedReason: string | null;
  isSelectable: boolean;
  canClear: boolean;
  /** Tooltip-style explanation of the status (leave / out-pass / remark). */
  statusNote: string | null;
}

/**
 * Phone layout of the attendance roster (the table stays from md up): one card
 * per student with large Present / Absent / Late toggles and a Leave shortcut,
 * so a warden can mark a corridor one-handed. Every action calls the same
 * handlers as the table's row menu (Absent / Late still ask for the remark the
 * server requires); rows the caller can't write show why instead of toggles.
 */
export function AttendanceRosterMobileList({
  area,
  canOpenStudent,
  rows,
  rowState,
  selected,
  onToggleSelect,
  avatarUrls,
  tz,
  isToday,
  isBusy,
  onPresent,
  onAbsent,
  onLate,
  onLeave,
  onClear,
}: {
  area: AttendanceArea;
  /** Link names to the student's profile (off for an Accountant without a student key). */
  canOpenStudent: boolean;
  rows: AttendanceDayRow[];
  rowState: (row: AttendanceDayRow) => MobileRosterRowState;
  selected: Set<string>;
  onToggleSelect: (row: AttendanceDayRow, checked: boolean) => void;
  avatarUrls: Record<string, string | undefined>;
  tz: string;
  isToday: boolean;
  isBusy: boolean;
  onPresent: (row: AttendanceDayRow) => void;
  onAbsent: (row: AttendanceDayRow) => void;
  onLate: (row: AttendanceDayRow) => void;
  onLeave: () => void;
  onClear: (row: AttendanceDayRow) => void;
}) {
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => {
        const state = rowState(r);
        const canWriteNow = !state.isLocked && !state.blockedReason && isToday;
        const markedAt = r.mark && r.mark.status === r.status ? r.mark.marked_at : null;
        const place = [r.room ? `Room ${r.room}${r.bed ? ` · Bed ${r.bed}` : ""}` : null, r.block]
          .filter(Boolean)
          .join(" · ");
        const isSelected = selected.has(r.id);
        const identity = (
          <>
            <StudentAvatar
              id={r.id}
              name={r.full_name}
              url={r.photo_path ? avatarUrls[r.photo_path] : undefined}
              className="h-10 w-10"
            />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-foreground">
                {r.full_name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {place || r.admission_number}
              </span>
            </span>
          </>
        );

        return (
          <li
            key={r.id}
            className={cn(
              "rounded-2xl border bg-card p-3 shadow-card-ambient transition-colors",
              isSelected ? "border-primary/40 bg-primary/5" : "border-border/70",
            )}
          >
            <div className="flex items-start gap-2">
              <label
                className={cn(
                  "-m-1 grid h-10 w-10 shrink-0 place-items-center rounded-xl",
                  state.isSelectable ? "cursor-pointer" : "cursor-not-allowed",
                )}
              >
                <Checkbox
                  checked={isSelected}
                  disabled={!state.isSelectable}
                  onCheckedChange={(v) => onToggleSelect(r, v === true)}
                  aria-label={`Select ${r.full_name}`}
                />
              </label>
              {canOpenStudent ? (
                <Link
                  {...attendanceStudentLink(area, r.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {identity}
                </Link>
              ) : (
                <div className="flex min-w-0 flex-1 items-center gap-2.5">{identity}</div>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="-m-1 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`More for ${r.full_name}`}
                  >
                    <Ellipsis className="h-4 w-4" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {canOpenStudent ? (
                    <DropdownMenuItem asChild>
                      <Link {...attendanceStudentLink(area, r.id)}>
                        <UserRound className="h-4 w-4" aria-hidden="true" />
                        View student
                      </Link>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={onLeave}>
                    <Bed className="h-4 w-4 text-info" aria-hidden="true" />
                    On Leave…
                  </DropdownMenuItem>
                  {r.mark && state.canClear ? (
                    <DropdownMenuItem
                      disabled={isBusy}
                      onSelect={() => onClear(r)}
                      className="text-destructive focus:text-destructive"
                    >
                      <Eraser className="h-4 w-4" aria-hidden="true" />
                      Clear mark
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-10">
              <AttendanceDayStatusPill status={r.status} />
              {markedAt ? (
                <span className="text-xs text-muted-foreground tabular-nums">
                  at {formatClock(markedAt, tz)}
                </span>
              ) : null}
            </div>
            {state.statusNote ? (
              <p className="mt-1 whitespace-pre-line pl-10 text-xs text-muted-foreground">
                {state.statusNote}
              </p>
            ) : null}

            {canWriteNow ? (
              <div
                className="mt-3 grid grid-cols-4 gap-1.5"
                role="group"
                aria-label={`Mark ${r.full_name}`}
              >
                <ToggleButton
                  label="Present"
                  icon={Check}
                  isOn={r.status === "PRESENT"}
                  tone="success"
                  disabled={isBusy || r.status === "PRESENT"}
                  onClick={() => onPresent(r)}
                />
                <ToggleButton
                  label="Absent"
                  icon={X}
                  isOn={r.status === "ABSENT"}
                  tone="destructive"
                  disabled={isBusy}
                  onClick={() => onAbsent(r)}
                />
                <ToggleButton
                  label="Late"
                  icon={Clock}
                  isOn={r.status === "LATE"}
                  tone="warning"
                  disabled={isBusy}
                  onClick={() => onLate(r)}
                />
                <ToggleButton
                  label="Leave"
                  icon={Bed}
                  isOn={r.status === "ON_LEAVE"}
                  tone="info"
                  disabled={false}
                  onClick={onLeave}
                />
              </div>
            ) : (
              <p className="mt-2.5 flex items-start gap-1.5 rounded-xl bg-muted/60 px-2.5 py-2 text-xs text-muted-foreground">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {state.isLocked
                  ? r.onApprovedLeave
                    ? "On approved leave — attendance is set by the leave request."
                    : "Out on a gate pass — set by the gate records."
                  : (state.blockedReason ?? "Marking is only possible for today.")}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const TOGGLE_ON: Record<"success" | "destructive" | "warning" | "info", string> = {
  success: "border-success/40 bg-success/10 text-success",
  destructive: "border-destructive/40 bg-destructive/10 text-destructive",
  warning: "border-warning/40 bg-warning/10 text-warning",
  info: "border-info/40 bg-info/10 text-info",
};

function ToggleButton({
  label,
  icon: Icon,
  isOn,
  tone,
  disabled,
  onClick,
}: {
  label: string;
  icon: typeof Check;
  isOn: boolean;
  tone: keyof typeof TOGGLE_ON;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={isOn}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isOn
          ? cn(TOGGLE_ON[tone], "font-semibold")
          : "border-border/70 bg-background text-foreground hover:bg-muted",
        // A pressed toggle stays fully coloured even though re-pressing is a no-op.
        disabled && !isOn && "opacity-50",
        disabled && "cursor-not-allowed",
      )}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
}
