import { Link } from "@tanstack/react-router";
import { CalendarCheck, CalendarX2, ExternalLink } from "lucide-react";

import { AttendanceDayStatusPill } from "@/components/attendance/workspace/AttendanceDayUi";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate } from "@/lib/ist";
import { TODAY_STATUS_META, type TodayStatus } from "@/lib/property-attendance";
import { ATTENDANCE_WINDOW_DAYS, type useStudentAttendance } from "@/lib/student-detail";
import { studentAttendancePageLink, type StudentDetailArea } from "@/lib/student-detail-access";
import { cn, toneClasses } from "@/lib/utils";

import { titleCase } from "./student-detail-display";
import { DetailEmpty, DetailSectionError } from "./StudentDetailUi";

function isTodayStatus(s: string): s is TodayStatus {
  return Object.hasOwn(TODAY_STATUS_META, s);
}

const SUMMARY: { key: "PRESENT" | "LATE" | "ABSENT" | "ON_LEAVE"; label: string }[] = [
  { key: "PRESENT", label: "Present" },
  { key: "LATE", label: "Late" },
  { key: "ABSENT", label: "Absent" },
  { key: "ON_LEAVE", label: "On leave" },
];

/** The student's last 30 days of attendance: a per-status summary and one row per marked day. */
export function StudentAttendancePanel({
  area,
  attendanceQ,
  onNavigateToProperty,
}: {
  area: StudentDetailArea;
  attendanceQ: ReturnType<typeof useStudentAttendance>;
  onNavigateToProperty?: () => void;
}) {
  if (attendanceQ.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading attendance">
        <Skeleton className="h-16 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (attendanceQ.isError || !attendanceQ.data) {
    return (
      <DetailSectionError
        message="We couldn't load attendance."
        onRetry={() => void attendanceQ.refetch()}
      />
    );
  }
  const att = attendanceQ.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {formatIstDate(att.from)} – {formatIstDate(att.to)} · last {ATTENDANCE_WINDOW_DAYS} days
        </p>
        <Button asChild variant="ghost" size="sm" className="h-10 rounded-xl lg:h-8">
          <Link {...studentAttendancePageLink(area)} onClick={onNavigateToProperty}>
            Attendance register <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div className="rounded-xl border border-border/80 bg-primary/5 p-3">
          <p className="text-xs text-muted-foreground">Attendance</p>
          <p className="font-display text-xl font-semibold text-foreground tabular-nums">
            {att.pct === null ? "—" : `${att.pct}%`}
          </p>
        </div>
        {SUMMARY.map(({ key, label }) => {
          const meta = TODAY_STATUS_META[key];
          const Icon = meta.icon;
          return (
            <div key={key} className="rounded-xl border border-border/80 p-3">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  className={cn(
                    "grid h-5 w-5 place-items-center rounded-md",
                    toneClasses[meta.tone],
                  )}
                >
                  <Icon className="h-3 w-3" aria-hidden="true" />
                </span>
                {label}
              </p>
              <p className="font-display text-xl font-semibold text-foreground tabular-nums">
                {att.counts[key]}
              </p>
            </div>
          );
        })}
      </div>

      {att.days.length === 0 ? (
        <DetailEmpty
          icon={CalendarX2}
          title="No attendance marked"
          description={`Nothing was recorded for this student in the last ${ATTENDANCE_WINDOW_DAYS} days.`}
        />
      ) : (
        <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/80">
          {att.days.map((d) => (
            <li key={d.date} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                <CalendarCheck
                  className="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{formatIstDate(d.date)}</p>
                  {d.notes || d.session !== "DAILY" ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {[d.session !== "DAILY" ? titleCase(d.session) : null, d.notes]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                </div>
              </div>
              {isTodayStatus(d.status) ? (
                <AttendanceDayStatusPill status={d.status} />
              ) : (
                <span className="text-xs text-muted-foreground">{titleCase(d.status)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
