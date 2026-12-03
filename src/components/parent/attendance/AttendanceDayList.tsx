import { AlertCircle, CalendarX2, CircleAlert, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentNotice } from "@/components/parent/ui";
import {
  IconTile,
  TonePill,
  softCardClasses,
  toneSurfaceClasses,
  toneTextClasses,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  REASON_STATUSES,
  attendanceSessionKey,
  attendanceStatusMeta,
  formatAttendanceDate,
  humanise,
} from "./attendance-format";
import type { AttendanceRecord } from "./queries";

/**
 * Day-by-day attendance for the selected month: date, session and a status
 * pill (colour + icon + text). Absent / Leave / Late rows also show the
 * warden's reason (or "No reason recorded"), as the previous list did.
 */
export function AttendanceDayList({
  records,
  isLoading,
  isError,
  onRetry,
}: {
  records: AttendanceRecord[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <div className={cn(softCardClasses, "divide-y divide-border/70")} aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3 p-4">
            <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-16" />
            </div>
            <Skeleton className="h-6 w-20 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <ParentNotice
        icon={AlertCircle}
        tone="danger"
        title={t("parent.attendance.loadErrorTitle")}
        body={t("parent.attendance.loadErrorBody")}
        action={
          <Button type="button" variant="outline" className="min-h-10" onClick={onRetry}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("parent.frame.retry")}
          </Button>
        }
      />
    );
  }

  if (records.length === 0) {
    return (
      <ParentNotice
        icon={CalendarX2}
        title={t("parent.attendance.monthEmptyTitle")}
        body={t("parent.attendance.monthEmptyBody")}
      />
    );
  }

  return (
    <ul className={cn(softCardClasses, "divide-y divide-border/70 overflow-hidden")}>
      {records.map((r) => (
        <AttendanceDayRow key={r.id} record={r} />
      ))}
    </ul>
  );
}

function AttendanceDayRow({ record }: { record: AttendanceRecord }) {
  const { t } = useTranslation();
  const meta = attendanceStatusMeta(record.status);
  const sessionKey = attendanceSessionKey(record.session);
  const sessionLabel = sessionKey ? t(sessionKey) : humanise(record.session);
  const statusLabel =
    meta.labelKey === "parent.attendance.status.unknown"
      ? humanise(record.status)
      : t(meta.labelKey);
  const showReason = REASON_STATUSES.has(record.status);
  const reason = record.notes?.trim();

  return (
    <li className="p-4">
      <div className="flex items-center gap-3">
        <IconTile icon={meta.icon} tone={meta.tone} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">
            {formatAttendanceDate(record.attendance_date)}
          </p>
          <p className="truncate text-xs text-muted-foreground">{sessionLabel}</p>
        </div>
        <TonePill tone={meta.tone} icon={meta.icon} className="shrink-0">
          {statusLabel}
        </TonePill>
      </div>
      {showReason ? (
        <div
          // Tinted in the status tone: Absent = danger, Late = warning, Leave = info.
          className={cn(
            "mt-3 flex items-start gap-2 rounded-xl border p-3",
            toneSurfaceClasses[meta.tone],
          )}
        >
          <CircleAlert
            className={cn("mt-0.5 h-4 w-4 shrink-0", toneTextClasses[meta.tone])}
            aria-hidden="true"
          />
          <p className="min-w-0 text-sm text-muted-foreground wrap-break-word">
            <span className={cn("font-semibold", toneTextClasses[meta.tone])}>
              {t("parent.attendance.reason")}:
            </span>{" "}
            {reason || t("parent.attendance.noReasonRecorded")}
          </p>
        </div>
      ) : null}
    </li>
  );
}
