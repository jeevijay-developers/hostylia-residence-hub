import { useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, DoorOpen, LogIn, LogOut, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentNotice } from "@/components/parent/ui";
import {
  SectionTitle,
  TonePill,
  softCardClasses,
  toneSoftClasses,
  type StudentTone,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PARENT_GATE_EVENTS_LIMIT, useParentGateEvents, type ParentGateEventRow } from "./queries";

/** Events shown before "Show all" expands to everything loaded. */
const COLLAPSED_EVENTS = 8;

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayLabelFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const clockFmt = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });

function safeDate(iso: string): Date | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface DayGroup {
  key: string;
  label: string;
  events: ParentGateEventRow[];
}

/**
 * Gate in / out activity (gate_events) as a day-grouped vertical timeline,
 * newest first. Same data as the old GateHistoryList.
 */
export function ParentGateActivityTimeline({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useParentGateEvents(studentId);
  const [isExpanded, setIsExpanded] = useState(false);

  const events = useMemo(() => q.data ?? [], [q.data]);
  const visible = isExpanded ? events : events.slice(0, COLLAPSED_EVENTS);
  const hasMore = events.length > visible.length;

  const groups = useMemo<DayGroup[]>(() => {
    const now = new Date();
    const todayKey = dayKeyFmt.format(now);
    const yesterdayKey = dayKeyFmt.format(new Date(now.getTime() - 86_400_000));
    const out: DayGroup[] = [];
    for (const e of visible) {
      const d = safeDate(e.event_at);
      const key = d ? dayKeyFmt.format(d) : "unknown";
      let group = out.find((g) => g.key === key);
      if (!group) {
        const label = !d
          ? "—"
          : key === todayKey
            ? t("parent.gatePass.history.today")
            : key === yesterdayKey
              ? t("parent.gatePass.history.yesterday")
              : dayLabelFmt.format(d);
        group = { key, label, events: [] };
        out.push(group);
      }
      group.events.push(e);
    }
    return out;
  }, [visible, t]);

  return (
    <section aria-labelledby="pgp-activity-heading" className="space-y-3">
      <SectionTitle
        id="pgp-activity-heading"
        title={t("parent.gatePass.history.title")}
        hasAccent={false}
        action={
          hasMore
            ? { label: t("parent.gatePass.viewAll"), onClick: () => setIsExpanded(true) }
            : undefined
        }
      />

      {q.isLoading ? (
        <div
          className={cn(softCardClasses, "space-y-4 p-5")}
          aria-busy="true"
          aria-label={t("parent.gatePass.history.loading")}
        >
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <Skeleton className="h-4 flex-1" />
            </div>
          ))}
        </div>
      ) : q.isError ? (
        <ParentNotice
          icon={AlertCircle}
          tone="danger"
          title={t("parent.gatePass.history.loadError")}
          action={
            <Button
              type="button"
              variant="outline"
              className="min-h-10"
              onClick={() => void q.refetch()}
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              {t("parent.frame.retry")}
            </Button>
          }
        />
      ) : events.length === 0 ? (
        <ParentNotice
          icon={DoorOpen}
          tone="primary"
          title={t("parent.gateHistory.emptyTitle")}
          body={t("parent.gateHistory.emptyBody")}
        />
      ) : (
        <div className={cn(softCardClasses, "space-y-5 p-5 sm:p-6")}>
          {groups.map((group) => (
            <div key={group.key}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {group.label}
              </h3>
              <ol className="mt-3">
                {group.events.map((e, i) => (
                  <GateEventItem key={e.id} event={e} isLast={i === group.events.length - 1} />
                ))}
              </ol>
            </div>
          ))}
          {isExpanded && events.length >= PARENT_GATE_EVENTS_LIMIT ? (
            <p className="text-center text-xs text-muted-foreground">
              {t("parent.gatePass.history.showingLatest", { count: events.length })}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}

function GateEventItem({ event, isLast }: { event: ParentGateEventRow; isLast: boolean }) {
  const { t } = useTranslation();
  const isIn = event.direction === "IN";
  const tone: StudentTone = isIn ? "info" : "primary";
  const Icon = isIn ? LogIn : LogOut;
  const d = safeDate(event.event_at);

  return (
    <li className="relative flex gap-4 pb-4 last:pb-0">
      {!isLast ? (
        <span
          aria-hidden="true"
          className="absolute left-5 top-11 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-border"
        />
      ) : null}
      <span
        aria-hidden="true"
        className={cn(
          "relative grid h-10 w-10 shrink-0 place-items-center rounded-full",
          toneSoftClasses[tone],
        )}
      >
        <Icon className="h-5 w-5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground sm:text-base">
            {isIn ? t("parent.gatePass.history.entered") : t("parent.gatePass.history.left")}
          </p>
          <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
            {d ? <time dateTime={event.event_at}>{clockFmt.format(d)}</time> : "—"}
          </p>
        </div>
        {event.is_late ? (
          <TonePill tone="danger" icon={AlertTriangle} className="shrink-0">
            {t("parent.gateHistory.late")}
          </TonePill>
        ) : null}
      </div>
    </li>
  );
}
