import { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  Eye,
  FileText,
  History,
  Info,
  MapPin,
  QrCode,
  RotateCw,
  Send,
  SquarePlus,
  Ticket,
  type LucideIcon,
} from "lucide-react";

import gateBanner from "@/assets/illustrations/gate-pass-banner.webp";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import {
  HeroBanner,
  QuickActionGrid,
  QuickActionTile,
  SectionTitle,
  SegmentedTabs,
  softCardClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GatePassRequestRow } from "./GatePassRequestRow";
import { GatePassRulesSheet } from "./GatePassRulesSheet";
import { NewGatePassSheet } from "./NewGatePassSheet";
import { matchesFilter, type GatePassFilter } from "./gate-pass-status";
import { MY_PASSES_LIMIT, useMyGatePasses } from "./queries";

/** Rows shown before "View all" expands the list (to everything loaded). */
const COLLAPSED_ROWS = 5;

export interface StudentGatePassListScreenProps {
  studentId: string;
  canWrite: boolean;
}

export function StudentGatePassListScreen({ studentId, canWrite }: StudentGatePassListScreenProps) {
  const passesQ = useMyGatePasses(studentId);
  const [filter, setFilter] = useState<GatePassFilter>("all");
  const [isExpanded, setIsExpanded] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isRulesOpen, setIsRulesOpen] = useState(false);
  const requestsRef = useRef<HTMLElement>(null);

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
    { value: "all", label: "All", count: counts?.all },
    { value: "pending", label: "Pending", count: counts?.pending },
    { value: "approved", label: "Approved", count: counts?.approved },
    { value: "rejected", label: "Rejected", count: counts?.rejected },
  ];

  const showRequests = (next: GatePassFilter) => {
    setFilter(next);
    setIsExpanded(true);
    requestsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    // Desktop (`lg`): banner + request list in the main column; actions and the
    // new-request card in the side column. Phones keep banner, actions, note,
    // new request, list via `order-*`.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      {/* The top bar shows the visible title and back button; keep an h1 for
          the document outline. */}
      <h1 className="sr-only">Gate Pass</h1>

      <div className={parentColumnClasses.main}>
        <HeroBanner
          className="order-1 lg:order-none"
          title="Need to go out?"
          description="Create a gate pass request in a few simple steps."
          artwork={{
            src: gateBanner,
            width: 960,
            height: 404,
            // object-cover + object-right-bottom crops the asset's transparent left
            // margin and outer bushes but keeps booth, barrier and gate. On phones a
            // 16:9 box makes the scene as tall as possible without losing the booth.
            // Below 375px the title wraps anyway, so the art keeps the kit's 60%.
            // From 375px it takes half, so "Need to go out?" stays on one line and
            // the card stays 116-132px tall instead of 160px. Known deviation from
            // the mockup: with the kit's 20px title and 14px text, the art covers
            // about 45% of the width and 2/3 of the height there, not ~55% and the
            // full height. From sm a 2:1 box keeps the wide desktop strip.
            className: "aspect-video object-cover min-[375px]:w-1/2 sm:aspect-[2/1]",
          }}
        />

        <section
          ref={requestsRef}
          aria-labelledby="gp-requests-heading"
          className="order-5 scroll-mt-4 space-y-3 lg:order-none"
        >
          <SectionTitle
            id="gp-requests-heading"
            title="My Requests"
            hasAccent={false}
            action={hasMore ? { label: "View all", onClick: () => setIsExpanded(true) } : undefined}
          />
          <SegmentedTabs
            value={filter}
            onValueChange={setFilter}
            items={tabs}
            label="Filter gate pass requests by status"
            countsFrom="sm"
          />

          {passesQ.isLoading ? (
            <ul className="space-y-3" aria-busy="true" aria-label="Loading requests">
              {Array.from({ length: 3 }).map((_, i) => (
                <li key={i}>
                  <Skeleton className="h-[104px] w-full rounded-2xl" />
                </li>
              ))}
            </ul>
          ) : passesQ.isError ? (
            <div
              role="alert"
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
              )}
            >
              <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
              <p>We couldn't load your gate pass requests.</p>
              <Button type="button" variant="outline" onClick={() => void passesQ.refetch()}>
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                Try again
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground",
              )}
            >
              <Ticket className="h-6 w-6 text-primary" aria-hidden="true" />
              <p>
                {passes.length === 0
                  ? "No gate pass requests yet."
                  : "No requests with this status."}
              </p>
            </div>
          ) : (
            <>
              <ul className="space-y-3">
                {visible.map((p) => (
                  <GatePassRequestRow key={p.id} pass={p} />
                ))}
              </ul>
              {isExpanded && passes.length >= MY_PASSES_LIMIT ? (
                <p className="text-center text-xs text-muted-foreground">
                  Showing your {MY_PASSES_LIMIT} most recent requests.
                </p>
              ) : null}
            </>
          )}
        </section>
      </div>

      <div className={parentColumnClasses.side}>
        <QuickActionGrid label="Gate pass actions" className="order-2 lg:order-none">
          <QuickActionTile
            icon={SquarePlus}
            label="New Request"
            isActive={canWrite}
            disabled={!canWrite}
            title={canWrite ? undefined : "You have view-only access to gate passes"}
            onClick={() => setIsFormOpen(true)}
          />
          <QuickActionTile
            icon={History}
            label="Request History"
            onClick={() => showRequests("all")}
          />
          <QuickActionTile
            icon={QrCode}
            label="My Passes"
            onClick={() => showRequests("approved")}
          />
          <QuickActionTile
            icon={Info}
            label="Gate Pass Rules"
            onClick={() => setIsRulesOpen(true)}
          />
        </QuickActionGrid>

        {/* The disabled tile has no pointer events (so no tooltip) and leaves the tab
          order, so say why in visible text for every user. */}
        {!canWrite ? (
          <p className="order-3 -mt-2 flex items-start gap-2 text-sm text-muted-foreground lg:order-none">
            <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            View only: you can see your gate passes, but you can&apos;t create new requests.
          </p>
        ) : null}

        {canWrite ? (
          <section
            aria-labelledby="gp-new-heading"
            className={cn(softCardClasses, "order-4 p-5 sm:p-6 lg:order-none")}
          >
            <h2
              id="gp-new-heading"
              className="font-display text-lg font-bold tracking-tight text-foreground"
            >
              New Gate Pass Request
            </h2>
            <ol className="mt-4 grid grid-cols-3 divide-x divide-border">
              <StepHint icon={CalendarDays} label="Select Date & Time" />
              <StepHint icon={MapPin} label="Add Destination" note="(Optional)" />
              <StepHint icon={FileText} label="Provide Reason" />
            </ol>
            <Button
              type="button"
              size="lg"
              className="mt-5 w-full rounded-2xl"
              onClick={() => setIsFormOpen(true)}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              Create Request
            </Button>
          </section>
        ) : null}
      </div>

      {canWrite ? (
        <NewGatePassSheet open={isFormOpen} onOpenChange={setIsFormOpen} studentId={studentId} />
      ) : null}
      <GatePassRulesSheet open={isRulesOpen} onOpenChange={setIsRulesOpen} studentId={studentId} />
    </div>
  );
}

function StepHint({ icon: Icon, label, note }: { icon: LucideIcon; label: string; note?: string }) {
  return (
    <li className="flex flex-col items-center gap-2 px-2 text-center">
      <Icon className="h-6 w-6 text-primary" aria-hidden="true" />
      <span className="text-xs leading-tight text-foreground sm:text-sm">
        {label}
        {note ? <span className="block text-muted-foreground">{note}</span> : null}
      </span>
    </li>
  );
}
