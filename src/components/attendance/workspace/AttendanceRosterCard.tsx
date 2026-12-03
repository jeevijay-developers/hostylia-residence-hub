import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { toast } from "sonner";
import {
  Bed,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock,
  Ellipsis,
  Eraser,
  Lock,
  RotateCw,
  Search,
  UserRound,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RoomSelector } from "@/components/attendance/RoomSelector";
import {
  AttendanceRemarkDialog,
  ClearMarksDialog,
  OnLeaveDialog,
  type RemarkRequest,
} from "@/components/attendance/workspace/AttendanceActionDialogs";
import {
  AttendanceDayStatusPill,
  CompactPagination,
  NumberedPagination,
  StudentAvatar,
} from "@/components/attendance/workspace/AttendanceDayUi";
import { AttendanceRosterMobileList } from "@/components/attendance/workspace/AttendanceRosterMobileList";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  DAY_STATUS_LABEL,
  DAY_STATUS_ORDER,
  ATTENDANCE_PAGE_SIZE,
  shiftDay,
  useAttendanceDayRoster,
  useClearAttendance,
  useMarkAttendance,
  withApprovedLeave,
  type AttendanceDayFilters,
  type AttendanceDayRow,
  type MarkEntry,
  type MarkableStatus,
} from "@/lib/attendance-day";
import {
  attendanceStudentLink,
  type AttendanceArea,
  type AttendancePermissions,
} from "@/lib/attendance-access";
import { useAvatarUrls } from "@/lib/avatar";
import { useStudentsOnApprovedLeave } from "@/lib/leave";
import { formatGateTime, useStudentsOnOutPass } from "@/lib/out-pass";
import { formatClock, formatDay } from "@/lib/property-attendance";
import type { AttendanceRoomCount } from "@/schemas/attendance";
import { cn, getErrorMessage } from "@/lib/utils";

export const ALL = "ALL";
/** Longest search the roster server fn accepts. */
export const SEARCH_MAX = 80;

export interface RosterFilterState {
  search: string;
  blockId: string;
  floorId: string;
  roomNumber: string;
  status: string;
}

interface Option {
  id: string;
  label: string;
}

/** Approved leave and Out-Pass are derived (leave request / gate records): never marked by hand. */
const isLocked = (r: AttendanceDayRow) => r.onApprovedLeave || r.status === "OUT_PASS";
/** Bulk actions skip every On Leave row too (a legacy mark can still be changed from its row menu). */
const isSelectable = (r: AttendanceDayRow) =>
  !isLocked(r) && r.status !== "ON_LEAVE" && r.status !== "OUT_PASS";

const triggerClass = "h-10 w-full rounded-xl text-sm sm:w-[150px]";

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}

/** Why the caller can't mark this student (role permission, or a block outside their scope). */
function writeBlockedReason(r: AttendanceDayRow, permissions: AttendancePermissions) {
  if (!permissions.canMark) return "You don’t have permission to mark attendance.";
  if (!r.canMark) {
    return `Your attendance access doesn’t cover ${r.block ? `block ${r.block}` : "this student’s room"}.`;
  }
  return null;
}

export function AttendanceRosterCard({
  area,
  permissions,
  propertyId,
  date,
  today,
  onDateChange,
  filterState,
  onFilterChange,
  serverFilters,
  blocks,
  floors,
  rooms,
  isRoomsLoading,
  isRoomsError,
  onRoomsOpen,
  isStructureError,
  onStructureRetry,
  studentTotal,
  mobileFirst = false,
}: {
  area: AttendanceArea;
  permissions: AttendancePermissions;
  propertyId: string;
  date: string;
  today: string;
  onDateChange: (date: string) => void;
  filterState: RosterFilterState;
  onFilterChange: (patch: Partial<RosterFilterState>) => void;
  /** The filters as sent to the server (debounced search, resolved room id). */
  serverFilters: AttendanceDayFilters;
  blocks: Option[];
  floors: Option[];
  rooms: AttendanceRoomCount[] | undefined;
  isRoomsLoading: boolean;
  isRoomsError: boolean;
  onRoomsOpen: () => void;
  isStructureError: boolean;
  onStructureRetry: () => void;
  studentTotal: number;
  /**
   * Staff phone layout (AttendanceWorkspace `mobileFirst`), below sm: the day
   * picker (no prev / next arrows — the calendar changes the day) and the search
   * share one 60 / 40 row, the bulk actions fit two rows, and below md the
   * roster pages with a one-row pager. sm+ is unchanged.
   */
  mobileFirst?: boolean;
}) {
  const isToday = date === today;
  const isMobile = useIsMobile();
  const [isDateOpen, setIsDateOpen] = useState(false);
  /** Bulk button labels: "Mark " is screen-reader-only on staff phones. */
  const markWord = <span className={cn(mobileFirst && "max-sm:sr-only")}>Mark </span>;
  const dayLabel = formatDay(date);

  // Page and selection both reset whenever the day or a filter changes.
  const viewKey = [
    propertyId,
    date,
    serverFilters.blockId,
    serverFilters.floorId,
    serverFilters.roomId,
    serverFilters.status,
    serverFilters.q,
  ].join("|");
  const [paging, setPaging] = useState({ key: viewKey, page: 0 });
  const page = paging.key === viewKey ? paging.page : 0;
  const selectionKey = `${viewKey}|${page}`;
  const [selection, setSelection] = useState<{ key: string; ids: Set<string> }>({
    key: selectionKey,
    ids: new Set(),
  });
  const selected = selection.key === selectionKey ? selection.ids : new Set<string>();
  const setSelected = (ids: Set<string>) => setSelection({ key: selectionKey, ids });

  const rosterQ = useAttendanceDayRoster(propertyId, date, serverFilters, page);
  const leaveQ = useStudentsOnApprovedLeave(propertyId, date);
  const rows = useMemo(
    () => withApprovedLeave(rosterQ.data?.rows ?? [], leaveQ.data),
    [rosterQ.data, leaveQ.data],
  );
  const total = rosterQ.data?.total ?? 0;
  const tz = rosterQ.data?.timeZone ?? "Asia/Kolkata";
  const avatarUrls = useAvatarUrls(rows.map((r) => r.photo_path));
  const outPassQ = useStudentsOnOutPass(propertyId, date);

  const canWrite = (r: AttendanceDayRow) => permissions.canMark && r.canMark;
  const canClearRow = (r: AttendanceDayRow) => permissions.canClear && r.canClear && !isLocked(r);
  const selectableRows = rows.filter((r) => isSelectable(r) && (canWrite(r) || canClearRow(r)));
  const selectedRows = rows.filter((r) => selected.has(r.id));
  const allSelected = selectableRows.length > 0 && selectableRows.every((r) => selected.has(r.id));
  const someSelected = selectedRows.length > 0 && !allSelected;

  const markMut = useMarkAttendance(propertyId);
  const clearMut = useClearAttendance();
  const [remarkRequest, setRemarkRequest] = useState<RemarkRequest | null>(null);
  const [remarkRows, setRemarkRows] = useState<AttendanceDayRow[]>([]);
  const [clearTarget, setClearTarget] = useState<{ ids: string[]; label: string } | null>(null);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);

  const isFiltered =
    !!serverFilters.q ||
    !!serverFilters.blockId ||
    !!serverFilters.floorId ||
    !!serverFilters.roomId ||
    !!serverFilters.status;

  const runMark = (
    students: AttendanceDayRow[],
    status: MarkableStatus,
    notes: string | undefined,
    onDone?: () => void,
  ) => {
    // The server drops approved-leave students too; locked rows and rows outside
    // the caller's write scope are never sent.
    const target = students.filter((r) => !isLocked(r) && canWrite(r));
    if (target.length === 0) {
      toast.error("None of the selected students can be marked by you.");
      return;
    }
    const entries: MarkEntry[] = target.map((r) => ({
      student_id: r.id,
      status,
      notes,
      blockId: r.writeBlockId,
    }));
    const label = DAY_STATUS_LABEL[status].toLowerCase();
    markMut.mutate(
      { date, entries },
      {
        onSuccess: (res) => {
          const skipped = res.requested - res.written;
          toast.success(
            target.length === 1 && res.written === 1
              ? `${target[0]?.full_name ?? "Student"} marked ${label}`
              : `${plural(res.written, "student", "students")} marked ${label}`,
            skipped > 0
              ? {
                  description: `${plural(skipped, "student was", "students were")} skipped — on approved leave.`,
                }
              : undefined,
          );
          setSelected(new Set());
          onDone?.();
        },
        onError: (e) => toast.error(getErrorMessage(e, "Failed to save attendance")),
      },
    );
  };

  const askRemark = (students: AttendanceDayRow[], status: "ABSENT" | "LATE") => {
    const target = students.filter((r) => !isLocked(r) && canWrite(r));
    if (target.length === 0) {
      toast.error("None of the selected students can be marked by you.");
      return;
    }
    const only = target.length === 1 ? target[0] : undefined;
    setRemarkRows(target);
    setRemarkRequest({
      status,
      students: target.map((r) => ({ id: r.id, name: r.full_name })),
      defaultRemark: only?.mark?.notes ?? "",
    });
  };

  const confirmClear = () => {
    if (!clearTarget) return;
    const requested = clearTarget.ids.length;
    clearMut.mutate(clearTarget.ids, {
      onSuccess: (n) => {
        if (n === 0) toast.error("No attendance records were deleted — you may not have access.");
        else
          toast.success(
            n === 1 ? "Attendance record deleted" : `${n} attendance records deleted`,
            n < requested ? { description: `${requested - n} could not be deleted.` } : undefined,
          );
        setClearTarget(null);
        setSelected(new Set());
      },
      onError: (e) => toast.error(getErrorMessage(e, "Failed to delete attendance record")),
    });
  };

  const selectedMarks = selectedRows.flatMap((r) => (r.mark && canClearRow(r) ? [r.mark.id] : []));
  const markDisabledReason = !permissions.canMark
    ? "You don’t have permission to mark attendance"
    : !isToday
      ? "Attendance can only be marked for today"
      : !selectedRows.some(canWrite)
        ? "Select students first"
        : undefined;
  const isBusy = markMut.isPending || clearMut.isPending;
  const hasRows = !rosterQ.isLoading && !rosterQ.isError && rows.length > 0;
  /** Staff phones: the three bulk buttons share the second row (two of six columns each). */
  const bulkButtonPhone = mobileFirst
    ? "col-span-2 max-sm:min-w-0 max-sm:gap-1.5 max-sm:px-2"
    : undefined;

  return (
    <div className="space-y-4">
      {/* Filter bar */}
      <Card className="flex flex-col gap-3 rounded-2xl border-border/80 p-3 shadow-card-ambient sm:p-4 xl:flex-row xl:items-center xl:justify-between">
        <div
          className={cn(
            "gap-2 sm:flex sm:flex-row sm:items-center",
            mobileFirst ? "grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "flex flex-col",
          )}
        >
          <div className={cn("flex items-center gap-2", mobileFirst && "min-w-0")}>
            <Popover open={isDateOpen} onOpenChange={setIsDateOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "h-10 flex-1 justify-start gap-2.5 rounded-xl px-3.5 font-medium sm:w-52 sm:flex-none",
                    mobileFirst && "max-sm:min-w-0 max-sm:gap-2 max-sm:px-3",
                  )}
                  aria-label={`Attendance date: ${dayLabel}`}
                >
                  <CalendarDays className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate tabular-nums">{dayLabel}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto rounded-xl p-0">
                <Calendar
                  mode="single"
                  selected={new Date(`${date}T00:00:00`)}
                  defaultMonth={new Date(`${date}T00:00:00`)}
                  onSelect={(d) => {
                    if (!d) return;
                    onDateChange(format(d, "yyyy-MM-dd"));
                    if (mobileFirst) setIsDateOpen(false);
                  }}
                />
                {/* Staff phones: "Today" lives here, as the date row has no room for it. */}
                {mobileFirst && !isToday ? (
                  <div className="border-t border-border/60 p-2 sm:hidden">
                    <Button
                      variant="ghost"
                      className="h-10 w-full rounded-lg text-sm"
                      onClick={() => {
                        onDateChange(today);
                        setIsDateOpen(false);
                      }}
                    >
                      Go to today
                    </Button>
                  </div>
                ) : null}
              </PopoverContent>
            </Popover>
            <Button
              variant="outline"
              size="icon"
              className={cn("h-10 w-10 shrink-0 rounded-xl", mobileFirst && "max-sm:hidden")}
              onClick={() => onDateChange(shiftDay(date, -1))}
              aria-label="Previous day"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className={cn("h-10 w-10 shrink-0 rounded-xl", mobileFirst && "max-sm:hidden")}
              onClick={() => onDateChange(shiftDay(date, 1))}
              aria-label="Next day"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            {!isToday ? (
              <Button
                variant="ghost"
                className={cn(
                  "h-10 shrink-0 rounded-xl px-3 text-sm",
                  mobileFirst && "max-sm:hidden",
                )}
                onClick={() => onDateChange(today)}
              >
                Today
              </Button>
            ) : null}
          </div>
          <div className={cn("relative w-full sm:w-60", mobileFirst && "min-w-0")}>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={filterState.search}
              onChange={(e) => onFilterChange({ search: e.target.value })}
              maxLength={SEARCH_MAX}
              placeholder={mobileFirst && isMobile ? "Search…" : "Search name, admission ID, room…"}
              aria-label="Search students by name, admission ID or room"
              className="h-10 rounded-xl pl-9 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center xl:flex-nowrap">
          {isStructureError ? (
            <Button
              variant="outline"
              className="col-span-2 h-10 gap-1.5 rounded-xl text-sm text-destructive"
              onClick={onStructureRetry}
              title="Block and floor filters couldn’t load"
            >
              <CircleAlert className="h-4 w-4" aria-hidden="true" />
              Filters unavailable · Try again
            </Button>
          ) : null}
          <Select
            value={filterState.blockId}
            disabled={isStructureError || blocks.length === 0}
            onValueChange={(v) => onFilterChange({ blockId: v, floorId: ALL, roomNumber: ALL })}
          >
            <SelectTrigger className={triggerClass} aria-label="Filter by block">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Blocks</SelectItem>
              {blocks.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filterState.floorId}
            disabled={isStructureError}
            onValueChange={(v) => onFilterChange({ floorId: v, roomNumber: ALL })}
          >
            <SelectTrigger className={triggerClass} aria-label="Filter by floor">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Floors</SelectItem>
              {floors.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <RoomSelector
            rooms={rooms}
            isLoading={isRoomsLoading}
            isError={isRoomsError}
            total={studentTotal}
            value={filterState.roomNumber}
            onChange={(v) => onFilterChange({ roomNumber: v })}
            onOpen={onRoomsOpen}
            className={cn(triggerClass, "sm:w-[170px]")}
          />
          <Select value={filterState.status} onValueChange={(v) => onFilterChange({ status: v })}>
            <SelectTrigger className={triggerClass} aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Status</SelectItem>
              {DAY_STATUS_ORDER.map((s) => (
                <SelectItem key={s} value={s}>
                  {DAY_STATUS_LABEL[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </Card>

      {/* Bulk action bar */}
      {/* Phones: a grid; sm+ unchanged. Staff phones (mobileFirst): two rows —
          [select all | more], then [present | absent | on leave]. Otherwise
          select-all on its own row, then two buttons per row. */}
      <div
        className={cn(
          "grid gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3",
          mobileFirst ? "grid-cols-6" : "grid-cols-2",
        )}
      >
        <label
          className={cn(
            "flex h-10 cursor-pointer items-center gap-3 rounded-xl border border-border/80 bg-card px-3.5 text-sm font-medium text-foreground shadow-card-ambient",
            mobileFirst ? "col-span-5 max-sm:min-w-0" : "col-span-2",
          )}
        >
          <Checkbox
            checked={allSelected ? true : someSelected ? "indeterminate" : false}
            disabled={selectableRows.length === 0}
            onCheckedChange={(v) =>
              setSelected(v === true ? new Set(selectableRows.map((r) => r.id)) : new Set())
            }
            aria-label="Select all students on this page"
          />
          <span className="tabular-nums">{selectedRows.length} Selected</span>
        </label>
        <Button
          variant="outline"
          className={cn(
            "h-10 gap-2 rounded-xl border-success/40 bg-success/10 text-success hover:bg-success/15 hover:text-success",
            bulkButtonPhone,
          )}
          disabled={!!markDisabledReason || isBusy}
          title={markDisabledReason}
          onClick={() => runMark(selectedRows, "PRESENT", undefined)}
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          <span>{markWord}Present</span>
        </Button>
        <Button
          variant="outline"
          className={cn(
            "h-10 gap-2 rounded-xl border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive",
            bulkButtonPhone,
          )}
          disabled={!!markDisabledReason || isBusy}
          title={markDisabledReason}
          onClick={() => askRemark(selectedRows, "ABSENT")}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          <span>{markWord}Absent</span>
        </Button>
        <Button
          variant="outline"
          className={cn(
            "h-10 gap-2 rounded-xl border-info/40 bg-info/10 text-info hover:bg-info/15 hover:text-info",
            bulkButtonPhone,
          )}
          onClick={() => setIsLeaveOpen(true)}
          title="On Leave is set by approving a leave request — opens the leave review"
        >
          <Bed className="h-4 w-4" aria-hidden="true" />
          <span>{markWord}On Leave</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className={cn(
                "h-10 w-full gap-2 rounded-xl sm:w-10",
                // Staff phones: an icon button at the end of the select-all row.
                mobileFirst && "col-start-6 row-start-1",
              )}
              aria-label="More bulk actions"
            >
              <Ellipsis className="h-4 w-4" />
              {mobileFirst ? null : <span className="sm:hidden">More</span>}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuItem
              disabled={!!markDisabledReason || isBusy}
              onSelect={() => askRemark(selectedRows, "LATE")}
              title={markDisabledReason}
            >
              <Clock className="h-4 w-4 text-warning" aria-hidden="true" />
              Mark Late
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={selectedMarks.length === 0 || isBusy}
              onSelect={() =>
                setClearTarget({
                  ids: selectedMarks,
                  label: plural(selectedMarks.length, "student", "students"),
                })
              }
              className="text-destructive focus:text-destructive"
            >
              <Eraser className="h-4 w-4" aria-hidden="true" />
              Clear marks
            </DropdownMenuItem>
            {!isToday ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Marking is only possible for today; marks can still be cleared.
                </DropdownMenuLabel>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        {!isToday ? (
          <p
            className={cn(
              "flex items-center gap-1.5 text-xs text-muted-foreground",
              mobileFirst ? "col-span-6" : "col-span-2",
            )}
          >
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Viewing {dayLabel} — attendance can only be marked for today.
          </p>
        ) : null}
      </div>

      {/* Table */}
      <Card
        className={cn(
          "rounded-2xl border-border/80 p-3 shadow-card-ambient sm:p-4",
          // Phones list the students as their own cards, so the wrapper steps back.
          hasRows && "max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:shadow-none",
        )}
      >
        {rosterQ.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : rosterQ.isError ? (
          <div className="py-12 text-center">
            <p className="text-sm text-muted-foreground">
              Couldn’t load the attendance roster right now.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3 gap-1.5"
              onClick={() => rosterQ.refetch()}
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <Users className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              {isFiltered ? "No students match your filters" : "No active students"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {isFiltered
                ? "Try another name, block, floor, room or status."
                : "Students appear here once they are admitted to this property."}
            </p>
          </div>
        ) : (
          <>
            <div className={cn("md:hidden", rosterQ.isFetching && "opacity-70")}>
              <AttendanceRosterMobileList
                area={area}
                canOpenStudent={permissions.canOpenStudent}
                rows={rows}
                rowState={(r) => {
                  const locked = isLocked(r);
                  const outPass = outPassQ.data?.get(r.id);
                  return {
                    isLocked: locked,
                    blockedReason: locked ? null : writeBlockedReason(r, permissions),
                    isSelectable: selectableRows.includes(r),
                    canClear: canClearRow(r),
                    statusNote:
                      [
                        r.status === "OUT_PASS" && outPass
                          ? `Left ${formatGateTime(outPass.out_at, outPass.tz)} · due back ${formatGateTime(outPass.expected_in_at, outPass.tz)}${outPass.is_overdue ? " · overdue" : ""}`
                          : null,
                        r.mark?.notes ? `Remark: ${r.mark.notes}` : null,
                      ]
                        .filter(Boolean)
                        .join("\n") || null,
                  };
                }}
                selected={selected}
                onToggleSelect={(r, checked) => {
                  const next = new Set(selected);
                  if (checked) next.add(r.id);
                  else next.delete(r.id);
                  setSelected(next);
                }}
                avatarUrls={avatarUrls}
                tz={tz}
                isToday={isToday}
                isBusy={isBusy}
                onPresent={(r) => runMark([r], "PRESENT", undefined)}
                onAbsent={(r) => askRemark([r], "ABSENT")}
                onLate={(r) => askRemark([r], "LATE")}
                onLeave={() => setIsLeaveOpen(true)}
                onClear={(r) => {
                  const markId = r.mark?.id;
                  if (markId) setClearTarget({ ids: [markId], label: r.full_name });
                }}
              />
            </div>
            <div
              className={cn("hidden overflow-x-auto md:block", rosterQ.isFetching && "opacity-70")}
            >
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-10">
                      <span className="sr-only">Select</span>
                    </TableHead>
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>Student</TableHead>
                    <TableHead>Admission ID</TableHead>
                    <TableHead>Room / Bed</TableHead>
                    <TableHead>Block</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Marked At</TableHead>
                    <TableHead className="w-16 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => {
                    const locked = isLocked(r);
                    const blockedReason = locked ? null : writeBlockedReason(r, permissions);
                    const cannotWrite = locked || !!blockedReason;
                    const outPass = outPassQ.data?.get(r.id);
                    const statusTitle = [
                      r.onApprovedLeave ? "Approved leave — set by the leave request" : null,
                      r.status === "OUT_PASS" && outPass
                        ? `Left ${formatGateTime(outPass.out_at, outPass.tz)} · due back ${formatGateTime(outPass.expected_in_at, outPass.tz)}${outPass.is_overdue ? " · overdue" : ""}`
                        : null,
                      r.mark?.notes ? `Remark: ${r.mark.notes}` : null,
                    ]
                      .filter(Boolean)
                      .join("\n");
                    const markedAt = r.mark && r.mark.status === r.status ? r.mark.marked_at : null;
                    return (
                      <TableRow key={r.id} data-state={selected.has(r.id) ? "selected" : undefined}>
                        <TableCell>
                          <Checkbox
                            checked={selected.has(r.id)}
                            disabled={!selectableRows.includes(r)}
                            title={
                              isSelectable(r)
                                ? (writeBlockedReason(r, permissions) ?? undefined)
                                : undefined
                            }
                            onCheckedChange={(v) => {
                              const next = new Set(selected);
                              if (v === true) next.add(r.id);
                              else next.delete(r.id);
                              setSelected(next);
                            }}
                            aria-label={`Select ${r.full_name}`}
                          />
                        </TableCell>
                        <TableCell className="text-muted-foreground tabular-nums">
                          {page * ATTENDANCE_PAGE_SIZE + i + 1}
                        </TableCell>
                        <TableCell>
                          {permissions.canOpenStudent ? (
                            <Link
                              {...attendanceStudentLink(area, r.id)}
                              className="flex items-center gap-2.5 font-medium text-foreground hover:text-primary"
                            >
                              <StudentAvatar
                                id={r.id}
                                name={r.full_name}
                                url={r.photo_path ? avatarUrls[r.photo_path] : undefined}
                              />
                              <span className="max-w-[180px] truncate">{r.full_name}</span>
                            </Link>
                          ) : (
                            <div className="flex items-center gap-2.5 font-medium text-foreground">
                              <StudentAvatar
                                id={r.id}
                                name={r.full_name}
                                url={r.photo_path ? avatarUrls[r.photo_path] : undefined}
                              />
                              <span className="max-w-[180px] truncate">{r.full_name}</span>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {r.admission_number}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {r.room ? (
                            `${r.room} / ${r.bed ?? "—"}`
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {r.block ?? <span className="text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell>
                          <AttendanceDayStatusPill
                            status={r.status}
                            title={statusTitle || undefined}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {markedAt ? (
                            formatClock(markedAt, tz)
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 rounded-lg"
                                aria-label={`Actions for ${r.full_name}`}
                              >
                                <Ellipsis className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                              {locked ? (
                                <DropdownMenuLabel className="flex items-start gap-1.5 text-xs font-normal text-muted-foreground">
                                  <Lock
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  {r.onApprovedLeave
                                    ? "On approved leave — attendance is set by the leave request."
                                    : "Out on a gate pass — set by the gate records."}
                                </DropdownMenuLabel>
                              ) : blockedReason ? (
                                <DropdownMenuLabel className="flex items-start gap-1.5 text-xs font-normal text-muted-foreground">
                                  <Lock
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  {blockedReason}
                                </DropdownMenuLabel>
                              ) : !isToday ? (
                                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                                  Marking is only possible for today.
                                </DropdownMenuLabel>
                              ) : null}
                              <DropdownMenuItem
                                disabled={
                                  cannotWrite || !isToday || isBusy || r.status === "PRESENT"
                                }
                                onSelect={() => runMark([r], "PRESENT", undefined)}
                              >
                                <Check className="h-4 w-4 text-success" aria-hidden="true" />
                                Mark Present
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={cannotWrite || !isToday || isBusy}
                                onSelect={() => askRemark([r], "ABSENT")}
                              >
                                <X className="h-4 w-4 text-destructive" aria-hidden="true" />
                                Mark Absent…
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={cannotWrite || !isToday || isBusy}
                                onSelect={() => askRemark([r], "LATE")}
                              >
                                <Clock className="h-4 w-4 text-warning" aria-hidden="true" />
                                Mark Late…
                              </DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setIsLeaveOpen(true)}>
                                <Bed className="h-4 w-4 text-info" aria-hidden="true" />
                                On Leave…
                              </DropdownMenuItem>
                              {permissions.canOpenStudent ? (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem asChild>
                                    <Link {...attendanceStudentLink(area, r.id)}>
                                      <UserRound className="h-4 w-4" aria-hidden="true" />
                                      View student
                                    </Link>
                                  </DropdownMenuItem>
                                </>
                              ) : null}
                              {r.mark && canClearRow(r) ? (
                                <DropdownMenuItem
                                  disabled={isBusy}
                                  onSelect={() => {
                                    const markId = r.mark?.id;
                                    if (markId)
                                      setClearTarget({ ids: [markId], label: r.full_name });
                                  }}
                                  className="text-destructive focus:text-destructive"
                                >
                                  <Eraser className="h-4 w-4" aria-hidden="true" />
                                  Clear mark
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <div className="mt-3 border-t border-border/60 pt-3">
              {/* Staff phones (the card list): one row, 40px page buttons. */}
              {mobileFirst ? (
                <CompactPagination
                  className="md:hidden"
                  page={page}
                  pageSize={ATTENDANCE_PAGE_SIZE}
                  total={total}
                  onPageChange={(p) => setPaging({ key: viewKey, page: p })}
                />
              ) : null}
              <div className={cn(mobileFirst && "max-md:hidden")}>
                <NumberedPagination
                  page={page}
                  pageSize={ATTENDANCE_PAGE_SIZE}
                  total={total}
                  onPageChange={(p) => setPaging({ key: viewKey, page: p })}
                />
              </div>
            </div>
          </>
        )}
      </Card>

      <AttendanceRemarkDialog
        request={remarkRequest}
        dayLabel={dayLabel}
        isSaving={markMut.isPending}
        onCancel={() => setRemarkRequest(null)}
        onConfirm={(remark) => {
          if (!remarkRequest) return;
          runMark(remarkRows, remarkRequest.status, remark, () => setRemarkRequest(null));
        }}
      />
      <ClearMarksDialog
        target={clearTarget}
        dayLabel={dayLabel}
        isPending={clearMut.isPending}
        onCancel={() => setClearTarget(null)}
        onConfirm={confirmClear}
      />
      <OnLeaveDialog
        propertyId={propertyId}
        canReview={permissions.canReviewLeave}
        open={isLeaveOpen}
        onOpenChange={setIsLeaveOpen}
      />
    </div>
  );
}
