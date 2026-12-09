import { useMemo, useState } from "react";
import { AlertCircle, Clock, LogOut, RotateCw, ShieldCheck, Ticket } from "lucide-react";
import { useTranslation } from "react-i18next";

import gateBanner from "@/assets/illustrations/gate-pass-banner.webp";
import { ParentNotice, parentColumnClasses, parentSplitClasses } from "@/components/parent/ui";
import {
  formatShortDateTime,
  matchesFilter,
  type GatePassFilter,
} from "@/components/student/gate-pass/gate-pass-status";
import {
  HeroBanner,
  SectionTitle,
  SegmentedTabs,
  TonePill,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ParentChild } from "@/lib/parent";
import { ParentGateActivityTimeline } from "./ParentGateActivityTimeline";
import { ParentGatePassRow } from "./ParentGatePassRow";
import { PARENT_PASSES_LIMIT, useParentGatePasses } from "./queries";

/** Rows shown before "View all" expands the list to everything loaded. */
const COLLAPSED_ROWS = 5;

/**
 * Parent Gate Pass screen (rendered inside ParentPageFrame with
 * `can_view_gate_events`, which is also what gp_parent_read / ge_parent_read
 * check). Read-only: parents no longer approve or reject passes — every
 * request goes straight to the warden — so there are no actions here.
 *
 * Desktop (`lg`): requests and the gate activity timeline fill the main
 * column; the hero, live status pill and warden note sit in the side column
 * (which also comes first in the DOM, so phones keep the same order).
 */
export function ParentGatePassScreen({ child }: { child: ParentChild }) {
  const { t } = useTranslation();
  const studentId = child.student_id;
  const firstName = child.student_name.trim().split(/\s+/)[0] || child.student_name;
  const passesQ = useParentGatePasses(studentId);
  const [filter, setFilter] = useState<GatePassFilter>("all");
  const [isExpanded, setIsExpanded] = useState(false);

  const passes = useMemo(() => passesQ.data ?? [], [passesQ.data]);
  const filtered = useMemo(
    () => passes.filter((p) => matchesFilter(p.status, filter)),
    [passes, filter],
  );
  const visible = isExpanded ? filtered : filtered.slice(0, COLLAPSED_ROWS);
  const hasMore = filtered.length > visible.length;

  const counts = passesQ.isSuccess
    ? {
        all: passes.length,
        pending: passes.filter((p) => matchesFilter(p.status, "pending")).length,
        approved: passes.filter((p) => matchesFilter(p.status, "approved")).length,
        rejected: passes.filter((p) => matchesFilter(p.status, "rejected")).length,
      }
    : null;

  const tabs: ReadonlyArray<SegmentedTabItem<GatePassFilter>> = [
    { value: "all", label: t("parent.gatePass.tabs.all"), count: counts?.all },
    { value: "pending", label: t("parent.gatePass.tabs.pending"), count: counts?.pending },
    { value: "approved", label: t("parent.gatePass.tabs.approved"), count: counts?.approved },
    { value: "rejected", label: t("parent.gatePass.tabs.rejected"), count: counts?.rejected },
  ];

  const activePass = passes.find((p) => p.status === "ACTIVE");
  const pendingCount = counts?.pending ?? 0;

  // The status pill sits under the hero, not inside it: next to the artwork the
  // text column is only ~130-170px wide on phones, which cut the pill off.
  let statusPill = null;
  if (passesQ.isLoading) {
    statusPill = <Skeleton className="h-7 w-44 rounded-full" />;
  } else if (activePass) {
    statusPill = (
      <TonePill tone="success" icon={LogOut} size="md">
        {t("parent.gatePass.status.ACTIVE")}
      </TonePill>
    );
  } else if (pendingCount > 0) {
    statusPill = (
      <TonePill tone="warning" icon={Clock} size="md">
        {t("parent.gatePass.heroPending", { count: pendingCount })}
      </TonePill>
    );
  }

  return (
    <div className={parentSplitClasses}>
      <div className={parentColumnClasses.side}>
        <HeroBanner
          title={
            activePass
              ? t("parent.gatePass.heroTitleOut", { name: firstName })
              : t("parent.gatePass.heroTitle", { name: firstName })
          }
          description={
            activePass
              ? t("parent.gatePass.heroOutBody", {
                  time: formatShortDateTime(activePass.expected_in_at),
                })
              : t("parent.gatePass.heroBody")
          }
          artwork={{
            src: gateBanner,
            width: 960,
            height: 404,
            // Student Gate Pass crop, but narrower on phones (as MessHero) so the
            // longer parent titles ("{name} is out right now") keep ~170px at 360px.
            className: "aspect-video object-cover w-[45%] sm:aspect-[2/1] sm:w-1/2",
          }}
        />

        {statusPill ? <div className="-mt-1 flex">{statusPill}</div> : null}

        <p className="-mt-1 flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          {t("parent.gatePass.wardenNote")}
        </p>
      </div>

      <div className={parentColumnClasses.main}>
        <section aria-labelledby="pgp-requests-heading" className="space-y-3">
          <SectionTitle
            id="pgp-requests-heading"
            title={t("parent.gatePass.requestsTitle")}
            hasAccent={false}
            action={
              hasMore
                ? { label: t("parent.gatePass.viewAll"), onClick: () => setIsExpanded(true) }
                : undefined
            }
          />
          <SegmentedTabs
            value={filter}
            onValueChange={setFilter}
            items={tabs}
            label={t("parent.gatePass.filterLabel")}
            countsFrom="sm"
          />

          {passesQ.isLoading ? (
            <ul className="space-y-3" aria-busy="true" aria-label={t("parent.gatePass.loading")}>
              {Array.from({ length: 3 }).map((_, i) => (
                <li key={i}>
                  <Skeleton className="h-[104px] w-full rounded-2xl" />
                </li>
              ))}
            </ul>
          ) : passesQ.isError ? (
            <ParentNotice
              icon={AlertCircle}
              tone="danger"
              title={t("parent.gatePass.loadErrorTitle")}
              body={t("parent.frame.loadErrorBody")}
              action={
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10"
                  onClick={() => void passesQ.refetch()}
                >
                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                  {t("parent.frame.retry")}
                </Button>
              }
            />
          ) : filtered.length === 0 ? (
            <ParentNotice
              icon={Ticket}
              tone="primary"
              title={
                passes.length === 0
                  ? t("parent.gatePass.emptyTitle")
                  : t("parent.gatePass.emptyFilter")
              }
              body={passes.length === 0 ? t("parent.gatePass.emptyBody") : undefined}
            />
          ) : (
            <>
              <ul className="space-y-3">
                {visible.map((p) => (
                  <ParentGatePassRow key={p.id} pass={p} />
                ))}
              </ul>
              {isExpanded && passes.length >= PARENT_PASSES_LIMIT ? (
                <p className="text-center text-xs text-muted-foreground">
                  {t("parent.gatePass.showingLatest", { count: PARENT_PASSES_LIMIT })}
                </p>
              ) : null}
            </>
          )}
        </section>

        <ParentGateActivityTimeline studentId={studentId} />
      </div>
    </div>
  );
}
