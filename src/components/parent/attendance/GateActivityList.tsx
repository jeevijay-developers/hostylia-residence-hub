import { useState } from "react";
import { AlertCircle, Clock, DoorOpen, LogIn, LogOut, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentNotice } from "@/components/parent/ui";
import { IconTile, TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatShortDateTime } from "./attendance-format";
import { useGateEvents } from "./queries";

const INITIAL_VISIBLE = 5;

/**
 * Recent gate entry / exit events (same data as the previous Gate history
 * list: last 30, newest first). Shows the first few with a "Show all" toggle
 * so the attendance screen stays short on a phone.
 */
export function GateActivityList({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useGateEvents(studentId);
  const [isExpanded, setIsExpanded] = useState(false);

  if (q.isLoading) {
    return (
      <div className={cn(softCardClasses, "divide-y divide-border/70")} aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3 p-4">
            <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-24" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (q.isError) {
    return (
      <ParentNotice
        icon={AlertCircle}
        tone="danger"
        title={t("parent.attendance.gateLoadError")}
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
    );
  }

  const events = q.data ?? [];
  if (events.length === 0) {
    return (
      <ParentNotice
        icon={DoorOpen}
        title={t("parent.gateHistory.emptyTitle")}
        body={t("parent.gateHistory.emptyBody")}
      />
    );
  }

  const visible = isExpanded ? events : events.slice(0, INITIAL_VISIBLE);
  const hiddenCount = events.length - visible.length;

  return (
    <div className="space-y-3">
      <ul className={cn(softCardClasses, "divide-y divide-border/70 overflow-hidden")}>
        {visible.map((e) => {
          const isIn = e.direction === "IN";
          return (
            <li key={e.id} className="flex items-center gap-3 p-4">
              <IconTile icon={isIn ? LogIn : LogOut} tone={isIn ? "success" : "violet"} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-foreground">
                  {isIn ? t("parent.attendance.gateIn") : t("parent.attendance.gateOut")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {formatShortDateTime(e.event_at)}
                </p>
              </div>
              {e.is_late ? (
                <TonePill tone="warning" icon={Clock} className="shrink-0">
                  {t("parent.gateHistory.late")}
                </TonePill>
              ) : null}
            </li>
          );
        })}
      </ul>
      {hiddenCount > 0 || isExpanded ? (
        <Button
          type="button"
          variant="ghost"
          className="min-h-10 w-full text-primary"
          onClick={() => setIsExpanded((v) => !v)}
          aria-expanded={isExpanded}
        >
          {isExpanded
            ? t("parent.attendance.showLess")
            : t("parent.attendance.showAllEvents", { count: events.length })}
        </Button>
      ) : null}
    </div>
  );
}
