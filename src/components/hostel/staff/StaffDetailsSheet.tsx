import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarDays,
  CircleCheck,
  CircleCheckBig,
  CircleSlash,
  CircleX,
  Clock,
  KeyRound,
  Mail,
  MapPin,
  Pencil,
  Phone,
  StickyNote,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { MonthPicker } from "@/components/attendance/workspace/AttendancePageHeader";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  addDays,
  effectiveStaffStatus,
  formatStaffPhone,
  monthEnd,
  shiftLabel,
  useStaffLeaves,
  useStaffMemberAttendance,
  type RosterStaff,
  type StaffAttendanceStatus,
  type StaffStatus,
} from "@/lib/property-staff";
import { cn } from "@/lib/utils";
import { DesignationChip, LoginBadge, StaffAvatar, StaffStatusPill } from "./staff-display";
import { fmtStaffDate } from "./staff-meta";

const DAY_META: Record<
  StaffAttendanceStatus,
  { label: string; icon: LucideIcon; className: string }
> = {
  PRESENT: { label: "Present", icon: CircleCheck, className: "bg-success/10 text-success" },
  ABSENT: { label: "Absent", icon: CircleX, className: "bg-destructive/10 text-destructive" },
  ON_LEAVE: { label: "On leave", icon: CalendarClock, className: "bg-warning/10 text-warning" },
};

function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className="break-words text-sm text-foreground">{children}</div>
      </div>
    </div>
  );
}

/**
 * One staff member: every roster field, a month's attendance as a calendar, current and
 * upcoming leave, and the same actions as the directory row (edit, status, remove).
 */
export function StaffDetailsSheet({
  staff: s,
  propertyId,
  today,
  todayMark,
  blockName,
  onClose,
  manage,
}: {
  staff: RosterStaff;
  propertyId: string;
  today: string;
  /** Today's attendance mark (decides the shown status, same rule as the directory). */
  todayMark: StaffAttendanceStatus | undefined;
  blockName: string | null;
  onClose: () => void;
  /** Edit / status / remove actions. Absent = read-only (a Warden's view of the roster). */
  manage?: {
    onEdit: () => void;
    onStatus: (status: StaffStatus) => void;
    onRemove: () => void;
  };
}) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const from = `${month}-01`;
  const end = monthEnd(from);
  const to = end < today ? end : today;
  const attQ = useStaffMemberAttendance(propertyId, s.id, from, to);
  const leavesQ = useStaffLeaves(propertyId, today, true);
  const myLeave = (leavesQ.data ?? []).filter((l) => l.staff_id === s.id);
  const status = effectiveStaffStatus(s, todayMark);

  const byDay = useMemo(
    () => new Map((attQ.data ?? []).map((r) => [r.attendance_date, r.status])),
    [attQ.data],
  );
  const counts = { PRESENT: 0, ABSENT: 0, ON_LEAVE: 0 };
  for (const v of byDay.values()) counts[v] += 1;
  const marked = counts.PRESENT + counts.ABSENT + counts.ON_LEAVE;
  const workDays = counts.PRESENT + counts.ABSENT;

  // Calendar cells from the 1st to the month end; days after today are shown but not marked.
  const days: string[] = [];
  for (let d = from; d <= end; d = addDays(d, 1)) days.push(d);
  // Monday-first offset for the first day of the month.
  const firstDow = (new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7;

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="space-y-3 text-left">
          <div className="flex items-start gap-3">
            <StaffAvatar id={s.id} name={s.full_name} size="lg" />
            <div className="min-w-0">
              <SheetTitle className="break-words">{s.full_name}</SheetTitle>
              <SheetDescription>
                {manage
                  ? "Staff member of this property"
                  : "Staff member of your property (view only)"}
              </SheetDescription>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <DesignationChip designation={s.designation} />
                <StaffStatusPill status={status} />
                {s.user_id ? <LoginBadge hint="Also has an app login" /> : null}
              </div>
            </div>
          </div>
        </SheetHeader>

        <div className="mt-5 space-y-5">
          <section className="divide-y divide-border/60 rounded-xl border border-border/80 px-3">
            <InfoRow icon={Phone} label="Phone">
              {s.phone ? formatStaffPhone(s.phone) : "—"}
            </InfoRow>
            <InfoRow icon={Mail} label="Email">
              {s.email ?? "—"}
            </InfoRow>
            <InfoRow icon={MapPin} label="Block / work area">
              {s.block_id ? (blockName ?? "A block") : (s.work_area ?? "—")}
            </InfoRow>
            <InfoRow icon={Clock} label="Shift">
              {shiftLabel(s) ?? "No shift set"}
            </InfoRow>
            <InfoRow icon={CalendarDays} label="Joined on">
              {s.joined_on ? fmtStaffDate(s.joined_on) : "—"}
            </InfoRow>
            <InfoRow icon={StickyNote} label="Notes">
              <span className="whitespace-pre-wrap">{s.notes ?? "—"}</span>
            </InfoRow>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Attendance</h3>
              <MonthPicker value={month} maxMonth={today.slice(0, 7)} onChange={setMonth} />
            </div>
            {attQ.isLoading ? (
              <Skeleton className="h-56 w-full rounded-xl" />
            ) : attQ.isError ? (
              <div className="rounded-xl border border-border/80 p-4 text-center" role="alert">
                <p className="text-sm text-muted-foreground">Couldn’t load attendance.</p>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => attQ.refetch()}>
                  Try again
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(DAY_META) as StaffAttendanceStatus[]).map((k) => {
                    const meta = DAY_META[k];
                    const Icon = meta.icon;
                    return (
                      <div key={k} className={cn("rounded-xl px-3 py-2", meta.className)}>
                        <p className="flex items-center gap-1 text-xs font-medium">
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          {meta.label}
                        </p>
                        <p className="font-display text-xl font-semibold tabular-nums">
                          {counts[k]}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {marked === 0
                    ? "No attendance marked in this month."
                    : `${marked} day${marked === 1 ? "" : "s"} marked${
                        workDays > 0
                          ? ` · ${Math.round((counts.PRESENT * 100) / workDays)}% present on working days`
                          : ""
                      }.`}
                </p>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
                  {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
                    <span key={d} className="py-1 font-medium text-muted-foreground">
                      {d}
                    </span>
                  ))}
                  {Array.from({ length: firstDow }).map((_, i) => (
                    <span key={`pad-${i}`} aria-hidden="true" />
                  ))}
                  {days.map((d) => {
                    const mark = byDay.get(d);
                    const meta = mark ? DAY_META[mark] : null;
                    const Icon = meta?.icon;
                    const future = d > today;
                    return (
                      <span
                        key={d}
                        title={`${fmtStaffDate(d)} · ${meta ? meta.label : future ? "Upcoming" : "Not marked"}`}
                        className={cn(
                          "flex h-9 flex-col items-center justify-center rounded-lg border tabular-nums",
                          meta
                            ? cn("border-transparent", meta.className)
                            : future
                              ? "border-dashed border-border/60 text-muted-foreground/50"
                              : "border-border/60 text-muted-foreground",
                          d === today && "ring-2 ring-primary/40",
                        )}
                      >
                        <span className="leading-none">{Number(d.slice(8))}</span>
                        {Icon ? <Icon className="mt-0.5 h-3 w-3" aria-hidden="true" /> : null}
                        <span className="sr-only">
                          {meta ? meta.label : future ? "upcoming" : "not marked"}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Current &amp; upcoming leave</h3>
            {leavesQ.isLoading ? (
              <Skeleton className="h-10 w-full rounded-lg" />
            ) : leavesQ.isError ? (
              <p className="text-sm text-muted-foreground">Couldn’t load leave.</p>
            ) : myLeave.length === 0 ? (
              <p className="text-sm text-muted-foreground">No leave from today on.</p>
            ) : (
              <ul className="space-y-1.5">
                {myLeave.map((l) => (
                  <li
                    key={l.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/80 px-3 py-2 text-sm"
                  >
                    <span className="flex items-center gap-2 text-foreground">
                      <CalendarClock className="h-4 w-4 text-warning" aria-hidden="true" />
                      {l.from === l.to
                        ? fmtStaffDate(l.from)
                        : `${fmtStaffDate(l.from)} – ${fmtStaffDate(l.to)}`}
                    </span>
                    {l.note ? (
                      <span className="truncate text-xs text-muted-foreground" title={l.note}>
                        {l.note}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {manage ? (
            <section className="flex flex-wrap gap-2 border-t border-border/60 pt-4">
              <Button className="rounded-xl" onClick={manage.onEdit}>
                <Pencil className="h-4 w-4" aria-hidden="true" /> Edit details
              </Button>
              {s.status === "ACTIVE" ? (
                todayMark === "ON_LEAVE" ? null : (
                  <Button
                    variant="outline"
                    className="rounded-xl"
                    onClick={() => manage.onStatus("ON_LEAVE")}
                  >
                    <CalendarClock className="h-4 w-4" aria-hidden="true" /> Mark on leave
                  </Button>
                )
              ) : (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => manage.onStatus("ACTIVE")}
                >
                  <CircleCheckBig className="h-4 w-4" aria-hidden="true" />
                  {s.status === "ON_LEAVE" ? "Back to active" : "Reactivate"}
                </Button>
              )}
              {s.status !== "INACTIVE" ? (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  onClick={() => manage.onStatus("INACTIVE")}
                >
                  <CircleSlash className="h-4 w-4" aria-hidden="true" /> Deactivate
                </Button>
              ) : null}
              {s.user_id ? (
                <Button asChild variant="outline" className="rounded-xl">
                  <Link to="/admin/staff">
                    <KeyRound className="h-4 w-4" aria-hidden="true" /> App access
                  </Link>
                </Button>
              ) : null}
              <Button
                variant="outline"
                className="rounded-xl border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={manage.onRemove}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove
              </Button>
            </section>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
