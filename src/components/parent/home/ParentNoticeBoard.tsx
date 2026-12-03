import { useState, type ReactNode } from "react";
import { BellOff, ChevronDown, CircleAlert, RotateCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formatShortDateTime } from "@/components/parent/attendance/attendance-format";
import { NOTICE_PRIORITY_META, noticePriority } from "@/components/student/notices/notice-display";
import { IconTile, SectionTitle, TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTenantNotices, type NoticeRow } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const INITIAL_VISIBLE = 3;

const PRIORITY_LABEL_KEYS = {
  URGENT: "parent.home.noticePriority.urgent",
  IMPORTANT: "parent.home.noticePriority.important",
  NORMAL: "parent.home.noticePriority.normal",
} as const;

/**
 * Home "Notice board": published, unexpired notices for the child's property
 * with audience ALL or PARENTS — same hook, arguments and filter as the
 * previous Home notice feed. There is no parent notices screen, so instead of
 * "See all" the latest few are shown with an in-place "Show all" toggle, and
 * each notice expands to its full text. The caller gates this on
 * `can_view_notices`.
 */
export function ParentNoticeBoard({ propertyId }: { propertyId: string }) {
  const { t } = useTranslation();
  const noticesQ = useTenantNotices(null, propertyId);
  const [isExpanded, setIsExpanded] = useState(false);
  const notices = (noticesQ.data ?? []).filter(
    (n) => n.audience_type === "ALL" || n.audience_type === "PARENTS",
  );

  let content: ReactNode;
  if (noticesQ.isLoading) {
    content = (
      <div className="space-y-3" aria-busy="true">
        {[0, 1].map((i) => (
          <div key={i} className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
            <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-2/5" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (noticesQ.isError) {
    content = (
      <div
        role="alert"
        className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4 text-sm")}
      >
        <IconTile icon={CircleAlert} tone="danger" shape="circle" />
        <span className="min-w-0 flex-1 text-muted-foreground">
          {t("parent.home.notices.loadError")}
        </span>
        <Button
          type="button"
          variant="outline"
          className="min-h-10"
          onClick={() => void noticesQ.refetch()}
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" /> {t("parent.frame.retry")}
        </Button>
      </div>
    );
  } else if (notices.length === 0) {
    content = (
      <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
        <IconTile icon={BellOff} tone="muted" shape="circle" />
        <p className="text-sm text-muted-foreground">{t("parent.home.notices.empty")}</p>
      </div>
    );
  } else {
    const visible = isExpanded ? notices : notices.slice(0, INITIAL_VISIBLE);
    content = (
      <div className="space-y-3">
        <ul className="space-y-3">
          {visible.map((n) => (
            <li key={n.id}>
              <NoticeItem notice={n} />
            </li>
          ))}
        </ul>
        {notices.length > INITIAL_VISIBLE ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-10 w-full text-primary"
            onClick={() => setIsExpanded((v) => !v)}
            aria-expanded={isExpanded}
          >
            {isExpanded
              ? t("parent.home.notices.showLess")
              : t("parent.home.notices.showAll", { count: notices.length })}
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <section aria-labelledby="parent-notice-board-heading" className="space-y-3">
      <SectionTitle id="parent-notice-board-heading" title={t("parent.home.notices.title")} />
      {content}
    </section>
  );
}

function NoticeItem({ notice }: { notice: NoticeRow }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const priority = noticePriority(notice.priority);
  const meta = NOTICE_PRIORITY_META[priority];
  const when = notice.published_at ?? notice.created_at;
  const bodyId = `parent-notice-body-${notice.id}`;

  return (
    <div className={softCardClasses}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-controls={bodyId}
        className="flex w-full items-start gap-3 rounded-2xl p-4 text-left transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <IconTile icon={meta.icon} tone={meta.tone} shape="circle" />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-foreground wrap-break-word">
            {notice.title}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            {priority !== "NORMAL" ? (
              <TonePill tone={meta.tone} icon={meta.icon}>
                {t(PRIORITY_LABEL_KEYS[priority])}
              </TonePill>
            ) : null}
            <span className="text-xs text-muted-foreground">{formatShortDateTime(when)}</span>
          </span>
        </span>
        <ChevronDown
          className={cn(
            "mt-1 h-5 w-5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {/* Body sits outside the toggle so the button's name stays the short
          header (title + date) and aria-controls points at a separate region.
          Indented to line up with the title (p-4 + 44px icon + gap-3). The
          clamp is on the inner <p> so hidden lines can't show in the padding. */}
      <div id={bodyId} className="-mt-2 px-4 pb-4 pl-18">
        <p
          className={cn(
            "whitespace-pre-wrap text-sm text-muted-foreground wrap-break-word",
            !isOpen && "line-clamp-2",
          )}
        >
          {notice.body}
        </p>
      </div>
    </div>
  );
}
