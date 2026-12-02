import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CheckCheck, CircleAlert, Loader2, Save, UserCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ALL_ROOMS, RoomSelector } from "@/components/attendance/RoomSelector";
import {
  AttendanceDayStatusPill,
  NumberedPagination,
  StudentAvatar,
} from "@/components/attendance/workspace/AttendanceDayUi";
import {
  useAttendanceDayRoster,
  useAttendanceDayRosterFetcher,
  useMarkAttendance,
  withApprovedLeave,
  type AttendanceDayRow,
  type MarkEntry,
  type MarkableStatus,
} from "@/lib/attendance-day";
import { useAvatarUrls } from "@/lib/avatar";
import { useStudentsOnApprovedLeave } from "@/lib/leave";
import { formatGateTime, useStudentsOnOutPass } from "@/lib/out-pass";
import type { AttendanceRoomCount } from "@/schemas/attendance";
import { cn, getErrorMessage } from "@/lib/utils";

export interface RoomOptions {
  list: AttendanceRoomCount[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onOpen: () => void;
}

/** Same page size the marking roster always used (STUDENTS_IN_PROPERTY_PAGE_SIZE). */
const SHEET_PAGE = 50;

const CHOICES: { value: MarkableStatus; label: string; active: string }[] = [
  { value: "PRESENT", label: "Present", active: "border-success/40 bg-success/10 text-success" },
  {
    value: "ABSENT",
    label: "Absent",
    active: "border-destructive/40 bg-destructive/10 text-destructive",
  },
  { value: "LATE", label: "Late", active: "border-warning/40 bg-warning/10 text-warning" },
];

const asMarkable = (s: string): MarkableStatus | null =>
  s === "PRESENT" || s === "ABSENT" || s === "LATE" ? s : null;

/**
 * The full marking flow for the selected day:
 *  1. one click marks everyone who is still Not marked as Present;
 *  2. a room-by-room sheet (or all rooms, 50 per page) with a Present / Absent /
 *     Late choice and remark per student, "Mark all Present" and Save — the
 *     same rules the previous marking roster had: an unmarked student defaults
 *     to Present, Absent / Late need a remark, approved-leave and Out-Pass
 *     students are locked and never sent, and only today can be marked.
 */
export function MarkAttendanceDialog({
  propertyId,
  rooms,
  open,
  onOpenChange,
  date,
  today,
  dayLabel,
  todayLabel,
  studentTotal,
  unmarkedCount,
  onGoToToday,
}: {
  propertyId: string;
  /** The room picker's options and state (already narrowed to the caller's blocks). */
  rooms: RoomOptions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: string;
  today: string;
  dayLabel: string;
  todayLabel: string;
  studentTotal: number;
  unmarkedCount: number | null;
  onGoToToday: () => void;
}) {
  const isToday = date === today;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Mark attendance</DialogTitle>
          <DialogDescription>{dayLabel}</DialogDescription>
        </DialogHeader>
        {isToday ? (
          open ? (
            <MarkingFlow
              propertyId={propertyId}
              rooms={rooms}
              date={date}
              studentTotal={studentTotal}
              unmarkedCount={unmarkedCount}
            />
          ) : null
        ) : (
          <div className="space-y-3 rounded-xl border border-warning/30 bg-warning/5 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-foreground">
              <CircleAlert className="h-4 w-4 text-warning" aria-hidden="true" />
              Attendance can only be marked for today.
            </p>
            <p className="text-muted-foreground">
              You’re viewing {dayLabel}. Saved marks for that day can still be cleared from the
              table.
            </p>
            <Button size="sm" onClick={onGoToToday}>
              Go to today ({todayLabel})
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function MarkingFlow({
  propertyId,
  rooms,
  date,
  studentTotal,
  unmarkedCount,
}: {
  propertyId: string;
  rooms: RoomOptions;
  date: string;
  studentTotal: number;
  unmarkedCount: number | null;
}) {
  const markMut = useMarkAttendance(propertyId);
  const fetchRoster = useAttendanceDayRosterFetcher();
  const [isMarkingAll, setIsMarkingAll] = useState(false);

  const markAllUnmarked = async () => {
    setIsMarkingAll(true);
    try {
      // Every student still Not marked today (leave / Out-Pass have their own status).
      const unmarked: AttendanceDayRow[] = [];
      for (let page = 0; page < 100; page += 1) {
        const res = await fetchRoster({
          data: {
            property_id: propertyId,
            date,
            block_id: null,
            floor_id: null,
            room_id: null,
            status: "NOT_MARKED",
            q: "",
            page,
            page_size: 1000,
          },
        });
        unmarked.push(...res.rows);
        if (unmarked.length >= res.total || res.rows.length === 0) break;
      }
      if (unmarked.length === 0) {
        toast.info("Everyone already has a mark for today.");
        return;
      }
      // Only students whose block the caller may write to (always everyone for an Admin).
      const writable = unmarked.filter((r) => r.canMark);
      const outOfScope = unmarked.length - writable.length;
      if (writable.length === 0) {
        toast.error("None of the unmarked students are in blocks you can mark.");
        return;
      }
      const res = await markMut.mutateAsync({
        date,
        entries: writable.map((r) => ({
          student_id: r.id,
          status: "PRESENT",
          blockId: r.writeBlockId,
        })),
      });
      toast.success(
        `${res.written.toLocaleString("en-IN")} ${res.written === 1 ? "student" : "students"} marked present`,
        outOfScope > 0
          ? { description: `${outOfScope} outside your attendance access were left unmarked.` }
          : undefined,
      );
    } catch (e) {
      toast.error(getErrorMessage(e, "Failed to save attendance"));
    } finally {
      setIsMarkingAll(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="flex flex-col gap-3 rounded-xl border border-border/80 bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-success/10 text-success">
            <UserCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-semibold text-foreground">Mark everyone not yet marked</p>
            <p className="text-xs text-muted-foreground">
              {unmarkedCount == null
                ? "Counting students without a mark…"
                : `${unmarkedCount.toLocaleString("en-IN")} of ${studentTotal.toLocaleString("en-IN")} students have no mark today. Students on leave or out on a pass are skipped.`}
            </p>
          </div>
        </div>
        <Button
          className="shrink-0 gap-2"
          disabled={isMarkingAll || markMut.isPending || unmarkedCount === 0}
          onClick={() => void markAllUnmarked()}
        >
          {isMarkingAll ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
          )}
          Mark {unmarkedCount ? unmarkedCount.toLocaleString("en-IN") : ""} present
        </Button>
      </section>

      <RoomSheet propertyId={propertyId} rooms={rooms} date={date} studentTotal={studentTotal} />
    </div>
  );
}

function RoomSheet({
  propertyId,
  rooms,
  date,
  studentTotal,
}: {
  propertyId: string;
  rooms: RoomOptions;
  date: string;
  studentTotal: number;
}) {
  const [roomNumber, setRoomNumber] = useState<string>(ALL_ROOMS);
  const roomId =
    roomNumber === ALL_ROOMS
      ? null
      : (rooms.list?.find((r) => r.room_number === roomNumber)?.room_id ?? null);
  const [paging, setPaging] = useState({ key: roomNumber, page: 0 });
  const page = paging.key === roomNumber ? paging.page : 0;

  const rosterQ = useAttendanceDayRoster(
    propertyId,
    date,
    { blockId: null, floorId: null, roomId, status: null, q: "" },
    page,
    SHEET_PAGE,
  );
  const leaveQ = useStudentsOnApprovedLeave(propertyId, date);
  const rows = useMemo(
    () => withApprovedLeave(rosterQ.data?.rows ?? [], leaveQ.data),
    [rosterQ.data, leaveQ.data],
  );
  const avatarUrls = useAvatarUrls(rows.map((r) => r.photo_path));
  const outPassQ = useStudentsOnOutPass(propertyId, date);

  const [overrides, setOverrides] = useState<Record<string, MarkableStatus>>({});
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const markMut = useMarkAttendance(propertyId);

  const isLocked = (r: AttendanceDayRow) => r.onApprovedLeave || r.status === "OUT_PASS";
  /** Unmarked students default to Present, exactly as the marking roster always did. */
  const effective = (r: AttendanceDayRow): MarkableStatus | null => {
    if (isLocked(r) || !r.canMark) return null;
    const o = overrides[r.id];
    if (o) return o;
    if (r.status === "NOT_MARKED") return "PRESENT";
    return asMarkable(r.status); // a legacy ON_LEAVE row stays unsent unless changed
  };
  const remarkOf = (r: AttendanceDayRow) =>
    remarks[r.id] ?? (overrides[r.id] ? "" : (r.mark?.notes ?? ""));

  const markable = rows.filter((r) => effective(r) !== null);

  const markAllPresent = () => {
    const next = { ...overrides };
    const nextRemarks = { ...remarks };
    for (const r of rows) {
      // never overwrite leave / Out-Pass, nor students outside the caller's blocks
      if (isLocked(r) || r.status === "ON_LEAVE" || !r.canMark) continue;
      next[r.id] = "PRESENT";
      delete nextRemarks[r.id];
    }
    setOverrides(next);
    setRemarks(nextRemarks);
  };

  const save = () => {
    const missing = markable.find((r) => effective(r) !== "PRESENT" && !remarkOf(r).trim());
    if (missing) {
      toast.error(`Add a remark for ${missing.full_name} before saving`);
      return;
    }
    const entries: MarkEntry[] = markable.flatMap((r) => {
      const status = effective(r);
      if (!status) return [];
      return [
        {
          student_id: r.id,
          status,
          notes: status === "PRESENT" ? undefined : remarkOf(r).trim(),
          blockId: r.writeBlockId,
        },
      ];
    });
    if (entries.length === 0) return;
    markMut.mutate(
      { date, entries },
      {
        onSuccess: () => {
          toast.success("Attendance saved");
          setOverrides({});
          setRemarks({});
        },
        onError: (e) => toast.error(getErrorMessage(e, "Failed to save attendance")),
      },
    );
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-foreground">Room by room</p>
          <p className="text-xs text-muted-foreground">
            Unmarked students start as Present. Absent and Late need a remark.
          </p>
        </div>
        <RoomSelector
          rooms={rooms.list}
          isLoading={rooms.isLoading}
          isError={rooms.isError}
          total={studentTotal}
          value={roomNumber}
          onChange={(v) => {
            setRoomNumber(v);
            setOverrides({});
            setRemarks({});
          }}
          onOpen={rooms.onOpen}
          className="h-9 w-full rounded-xl sm:w-56"
        />
      </div>

      <div className="max-h-[42vh] overflow-y-auto rounded-xl border border-border/80">
        {rosterQ.isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : rosterQ.isError ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            Couldn’t load the students.{" "}
            <Button variant="link" className="h-auto p-0" onClick={() => rosterQ.refetch()}>
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No active students {roomId ? "in this room" : "in this property"}.
          </p>
        ) : (
          <ul className={cn("divide-y divide-border/60", rosterQ.isFetching && "opacity-70")}>
            {rows.map((r) => {
              const status = effective(r);
              const outPass = outPassQ.data?.get(r.id);
              const remark = remarkOf(r);
              const needsRemark = status === "ABSENT" || status === "LATE";
              return (
                <li
                  key={r.id}
                  className={cn(
                    "space-y-2 p-3",
                    needsRemark && !remark.trim() && "border-l-4 border-destructive/70",
                  )}
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <StudentAvatar
                        id={r.id}
                        name={r.full_name}
                        url={r.photo_path ? avatarUrls[r.photo_path] : undefined}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {r.full_name}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {r.admission_number}
                          {r.room ? ` · Room ${r.room}${r.bed ? ` / ${r.bed}` : ""}` : ""}
                          {r.block ? ` · ${r.block}` : ""}
                        </p>
                        {outPass && r.status === "OUT_PASS" ? (
                          <p className="text-[11px] text-muted-foreground">
                            Left {formatGateTime(outPass.out_at, outPass.tz)} · due back{" "}
                            {formatGateTime(outPass.expected_in_at, outPass.tz)}
                            {outPass.is_overdue ? " · overdue" : ""}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {status === null && !isLocked(r) && !r.canMark ? (
                      <span className="flex items-center gap-2 self-start sm:self-center">
                        <AttendanceDayStatusPill status={r.status} />
                        <span className="text-[11px] text-muted-foreground">
                          Outside your attendance access
                        </span>
                      </span>
                    ) : status === null && isLocked(r) ? (
                      <AttendanceDayStatusPill
                        status={r.onApprovedLeave ? "ON_LEAVE" : "OUT_PASS"}
                        className="self-start sm:self-center"
                        title={
                          r.onApprovedLeave
                            ? "Approved leave — set by the leave request"
                            : "Out on a gate pass — set by the gate records"
                        }
                      />
                    ) : (
                      <div
                        role="radiogroup"
                        aria-label={`Attendance for ${r.full_name}`}
                        className="flex shrink-0 gap-1.5"
                      >
                        {r.status === "ON_LEAVE" && !overrides[r.id] ? (
                          <AttendanceDayStatusPill status="ON_LEAVE" className="mr-1" />
                        ) : null}
                        {CHOICES.map((c) => (
                          <button
                            key={c.value}
                            type="button"
                            role="radio"
                            aria-checked={status === c.value}
                            onClick={() => {
                              setOverrides({ ...overrides, [r.id]: c.value });
                              if (c.value === "PRESENT") {
                                const next = { ...remarks };
                                delete next[r.id];
                                setRemarks(next);
                              }
                            }}
                            className={cn(
                              "h-8 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              status === c.value
                                ? c.active
                                : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {needsRemark ? (
                    <Input
                      placeholder="Remark required — e.g. Sick, Medical Leave, Went Home"
                      value={remark}
                      maxLength={500}
                      onChange={(e) => setRemarks({ ...remarks, [r.id]: e.target.value })}
                      className="h-9 rounded-lg text-xs"
                      aria-label={`Remark for ${r.full_name}`}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {(rosterQ.data?.total ?? 0) > SHEET_PAGE ? (
        <NumberedPagination
          page={page}
          pageSize={SHEET_PAGE}
          total={rosterQ.data?.total ?? 0}
          onPageChange={(p) => {
            setPaging({ key: roomNumber, page: p });
            setOverrides({});
            setRemarks({});
          }}
        />
      ) : null}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          variant="outline"
          className="gap-2"
          onClick={markAllPresent}
          disabled={!rows.length}
        >
          <CheckCheck className="h-4 w-4 text-success" aria-hidden="true" />
          Mark all Present
        </Button>
        <Button
          className="gap-2"
          onClick={save}
          disabled={markMut.isPending || markable.length === 0}
          title="Saves every student shown on this page"
        >
          {markMut.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-4 w-4" aria-hidden="true" />
          )}
          Save{" "}
          {markable.length
            ? `${markable.length} ${markable.length === 1 ? "student" : "students"}`
            : ""}
        </Button>
      </div>
    </section>
  );
}
