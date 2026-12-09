import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Eye, MessageSquareWarning, RotateCw, SquarePlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import complaintsBanner from "@/assets/illustrations/complaints-banner.webp";
import { ParentNotice, parentColumnClasses, parentSplitClasses } from "@/components/parent/ui";
import {
  COMPLAINT_FILTERS,
  countComplaintsByFilter,
  matchesComplaintFilter,
  type ComplaintFilter,
} from "@/components/student/complaints/complaint-status";
import {
  HeroBanner,
  SectionTitle,
  SegmentedTabs,
  softCardClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useComplaints } from "@/lib/complaint";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { parentComplaintFilterLabel } from "./complaint-labels";
import { ParentComplaintDetailsSheet } from "./ParentComplaintDetailsSheet";
import { ParentComplaintRow } from "./ParentComplaintRow";
import { ParentRaiseComplaintCard } from "./ParentRaiseComplaintCard";

/**
 * Parent Complaints (rendered inside ParentPageFrame with
 * `can_view_complaints`, the same flag the feed's RLS checks): hero, the
 * raise-complaint form (only when `can_create_complaints`), status tabs and
 * rows that open a read-only details sheet. `highlightId` (from a
 * notification's `?complaintId=`) outlines that complaint, scrolls to it and
 * opens its details once.
 *
 * Desktop (`lg`): the raise form (when open) and the list fill the main
 * column; the hero and the view-only note sit in the side column. Phones keep
 * hero, form or note, list (via `order-*`).
 */
export function ParentComplaintsScreen({
  child,
  userId,
  highlightId,
}: {
  child: ParentChild;
  userId: string;
  highlightId?: string;
}) {
  const { t } = useTranslation();
  const q = useComplaints({ studentId: child.student_id });
  const canRaise = child.can_create_complaints;

  const [filter, setFilter] = useState<ComplaintFilter>("all");
  const [isFormOpen, setFormOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const lastOpenedId = useRef<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const handledHighlight = useRef<string | null>(null);

  const all = useMemo(() => q.data ?? [], [q.data]);
  const visible = useMemo(
    () => all.filter((c) => matchesComplaintFilter(c.status, filter)),
    [all, filter],
  );
  const counts = q.isSuccess ? countComplaintsByFilter(all) : null;
  const selected = selectedId ? (all.find((c) => c.id === selectedId) ?? null) : null;

  // Notification deep link: scroll to + open the complaint once it has loaded.
  useEffect(() => {
    if (!highlightId || handledHighlight.current === highlightId) return;
    if (!all.some((c) => c.id === highlightId)) return;
    handledHighlight.current = highlightId;
    setFilter("all");
    const frame = requestAnimationFrame(() => {
      rowRefs.current.get(highlightId)?.scrollIntoView({ behavior: "smooth", block: "center" });
      lastOpenedId.current = highlightId;
      setSelectedId(highlightId);
    });
    return () => cancelAnimationFrame(frame);
  }, [highlightId, all]);

  function openForm() {
    setFormOpen(true);
    requestAnimationFrame(() =>
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }

  const tabItems: SegmentedTabItem<ComplaintFilter>[] = COMPLAINT_FILTERS.map(({ value }) => ({
    value,
    label: parentComplaintFilterLabel(t, value),
    count: counts ? counts[value] : null,
  }));

  return (
    <div className={parentSplitClasses}>
      <div className={parentColumnClasses.side}>
        <div className="order-1 lg:order-none">
          <HeroBanner
            variant="soft"
            tone="primary"
            title={<span className="text-foreground">{t("parent.complaints.heroTitle")}</span>}
            description={t("parent.complaints.heroBody", { name: child.student_name })}
            artwork={{
              src: complaintsBanner,
              width: 720,
              height: 501,
              className: "aspect-[2/1] w-1/2 object-cover object-[50%_30%] sm:w-2/5",
            }}
          >
            {canRaise && !isFormOpen ? (
              <Button type="button" className="min-h-10" onClick={openForm}>
                <SquarePlus className="h-4 w-4" aria-hidden="true" />
                {t("parent.complaints.raiseCta")}
              </Button>
            ) : null}
          </HeroBanner>
        </div>

        {!canRaise ? (
          <p
            className={cn(
              softCardClasses,
              "order-2 flex items-start gap-3 p-4 text-sm text-muted-foreground shadow-none lg:order-none",
            )}
          >
            <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t("parent.complaints.viewOnly")}
          </p>
        ) : null}
      </div>

      <div className={parentColumnClasses.main}>
        {canRaise && isFormOpen ? (
          <div ref={formRef} className="order-2 scroll-mt-4 lg:order-none">
            <ParentRaiseComplaintCard
              child={child}
              userId={userId}
              onCancel={() => setFormOpen(false)}
              onDone={() => {
                setFormOpen(false);
                setFilter("all");
                requestAnimationFrame(() => {
                  listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                  listRef.current?.focus({ preventScroll: true });
                });
              }}
            />
          </div>
        ) : null}

        <section
          ref={listRef}
          tabIndex={-1}
          aria-labelledby="parent-complaints-list-title"
          className="order-3 scroll-mt-4 space-y-3 rounded-2xl focus-visible:outline-none lg:order-none"
        >
          <SectionTitle
            id="parent-complaints-list-title"
            title={t("parent.complaints.listTitle")}
          />

          <SegmentedTabs
            value={filter}
            onValueChange={setFilter}
            items={tabItems}
            label={t("parent.complaints.filterLabel")}
            countsFrom="sm"
          />

          {q.isLoading ? (
            <div aria-busy="true">
              <span className="sr-only" role="status">
                {t("parent.complaints.loading")}
              </span>
              <ul className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <li key={i} className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
                    <Skeleton className="h-11 w-11 shrink-0 rounded-2xl" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-5 w-2/3" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : q.isError ? (
            <ParentNotice
              icon={AlertCircle}
              tone="danger"
              title={t("parent.complaints.loadErrorTitle")}
              body={t("parent.complaints.loadErrorBody")}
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
          ) : all.length === 0 ? (
            <ParentNotice
              icon={MessageSquareWarning}
              title={t("parent.complaints.emptyTitle")}
              body={t("parent.complaints.emptyBody")}
            />
          ) : visible.length === 0 ? (
            <ParentNotice
              icon={MessageSquareWarning}
              title={t("parent.complaints.filterEmptyTitle")}
              body={t("parent.complaints.filterEmptyBody")}
              action={
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10"
                  onClick={() => setFilter("all")}
                >
                  {t("parent.complaints.showAll")}
                </Button>
              }
            />
          ) : (
            <ul className="space-y-3">
              {visible.map((c) => (
                <ParentComplaintRow
                  key={c.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(c.id, el);
                    else rowRefs.current.delete(c.id);
                  }}
                  complaint={c}
                  isHighlighted={c.id === highlightId}
                  onOpen={() => {
                    lastOpenedId.current = c.id;
                    setSelectedId(c.id);
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <ParentComplaintDetailsSheet
        complaint={selected}
        child={child}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        onCloseAutoFocus={(e) => {
          // No SheetTrigger: send focus back to the row that opened the sheet.
          const row = lastOpenedId.current ? rowRefs.current.get(lastOpenedId.current) : undefined;
          if (row) {
            e.preventDefault();
            row.focus({ preventScroll: true });
          }
        }}
      />
    </div>
  );
}
