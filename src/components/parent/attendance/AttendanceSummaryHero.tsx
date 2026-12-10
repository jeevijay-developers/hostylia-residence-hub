import type { ReactNode } from "react";
import { AlertCircle, CircleDashed, DoorOpen, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  CalendarIllustration,
  HeroBanner,
  IconTile,
  TonePill,
  softCardClasses,
} from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { attendanceStatusMeta, formatMonthLabel } from "./attendance-format";
import type { AttendanceMonthSummary } from "./queries";

/** Pills sit on the solid primary card, so they use the card colour as their fill. */
const HERO_PILL = "bg-card";

export type AttendanceSummaryState =
  | { kind: "loading" }
  | { kind: "error"; onRetry: () => void }
  | { kind: "ready"; summary: AttendanceMonthSummary | null };

/**
 * Monthly summary: solid hero with the attendance % for the month, then
 * Present / Absent / Late / Leave count cells (colour + icon + text).
 */
export function AttendanceSummaryHero({
  month,
  state,
}: {
  month: string;
  state: AttendanceSummaryState;
}) {
  const { t } = useTranslation();
  const monthLabel = formatMonthLabel(month);
  const summary = state.kind === "ready" ? state.summary : null;
  const hasMarks = !!summary && summary.markedDays > 0;

  let title: ReactNode = "—";
  let pill: ReactNode = null;
  if (state.kind === "loading") {
    title = <span className="block h-9 w-28 animate-pulse rounded-md bg-primary-foreground/20" />;
    pill = <span className="block h-6 w-36 animate-pulse rounded-full bg-primary-foreground/20" />;
  } else if (state.kind === "error") {
    pill = (
      <button
        type="button"
        onClick={state.onRetry}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-card px-3 py-2 text-sm font-medium text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
        {t("parent.attendance.loadErrorRetry")}
        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  } else if (!hasMarks || !summary) {
    pill = (
      <TonePill tone="muted" icon={CircleDashed} className={HERO_PILL}>
        {t("parent.attendance.noneMarked")}
      </TonePill>
    );
  } else {
    title = summary.attendancePct === null ? "—" : `${formatPct(summary.attendancePct)}%`;
    pill = (
      <div className="flex flex-wrap gap-2">
        <TonePill tone="primary" className={HERO_PILL}>
          {t("parent.attendance.markedDays", { count: summary.markedDays })}
        </TonePill>
        {summary.outPassDays > 0 ? (
          <TonePill tone="violet" icon={DoorOpen} className={HERO_PILL}>
            {t("parent.attendance.outPassDays", { count: summary.outPassDays })}
          </TonePill>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <HeroBanner
        eyebrow={t("parent.attendance.heroEyebrow", { month: monthLabel })}
        title={title}
        titleAs="p"
        hasDivider
        illustration={<CalendarIllustration className="h-auto w-full" />}
      >
        {pill}
      </HeroBanner>

      <ul
        className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2"
        aria-label={t("parent.attendance.countsLabel", { month: monthLabel })}
      >
        {COUNT_CELLS.map(({ status, pick }) => (
          <CountCell
            key={status}
            status={status}
            value={summary ? pick(summary) : 0}
            isLoading={state.kind === "loading"}
            isError={state.kind === "error"}
          />
        ))}
      </ul>
    </div>
  );
}

const COUNT_CELLS: ReadonlyArray<{
  status: string;
  pick: (s: AttendanceMonthSummary) => number;
}> = [
  { status: "PRESENT", pick: (s) => s.presentDays },
  { status: "ABSENT", pick: (s) => s.absentDays },
  { status: "LATE", pick: (s) => s.lateDays },
  { status: "ON_LEAVE", pick: (s) => s.leaveDays },
];

function formatPct(pct: number): string {
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(1).replace(/\.0$/, "");
}

function CountCell({
  status,
  value,
  isLoading,
  isError,
}: {
  status: string;
  value: number;
  isLoading: boolean;
  isError: boolean;
}) {
  const { t } = useTranslation();
  const meta = attendanceStatusMeta(status);
  return (
    <li className={cn(softCardClasses, "flex items-center gap-3 p-3 sm:p-4")}>
      <IconTile icon={meta.icon} tone={meta.tone} size="sm" />
      <div className="min-w-0">
        <p className="truncate text-xs text-muted-foreground sm:text-sm">{t(meta.labelKey)}</p>
        {isLoading ? (
          <Skeleton className="mt-1 h-5 w-8" />
        ) : (
          <p className="font-display text-lg font-bold tabular-nums text-foreground">
            {isError ? (
              <>
                <span aria-hidden="true">—</span>
                <span className="sr-only">{t("parent.attendance.unavailable")}</span>
              </>
            ) : (
              value
            )}
          </p>
        )}
      </div>
    </li>
  );
}
