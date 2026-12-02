import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Clock, Hourglass } from "lucide-react";

import {
  IconTile,
  TonePill,
  softCardClasses,
  toneTextClasses,
  type StudentTone,
} from "@/components/student/ui";
import { cn } from "@/lib/utils";
import {
  NOTICE_PRIORITY_META,
  expiryLabel,
  noticeCategoryMeta,
  noticePriority,
  publishedLabel,
  type StudentNotice,
} from "./notice-display";

/** Solid left accent bar per priority tone (decorative; the pill carries the text + icon). */
const ACCENT_BAR: Record<StudentTone, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  info: "bg-info",
  violet: "bg-neutral-accent",
  muted: "bg-muted-foreground/40",
};

/** Bodies longer than this always get the toggle, even before layout is measured. */
const LONG_BODY_CHARS = 280;

export interface NoticeCardProps {
  notice: StudentNotice;
  /** Current time (ticks), for the relative "13 days ago" and expiry labels. */
  now: number;
}

/**
 * One notice in the student feed. Renders an <li>; wrap cards in a <ul>.
 * The body is clamped to three lines with a "Read more" toggle that only
 * appears when the text actually overflows (or is long).
 */
export function NoticeCard({ notice, now }: NoticeCardProps) {
  const priority = NOTICE_PRIORITY_META[noticePriority(notice.priority)];
  const category = noticeCategoryMeta(notice.category);
  const published = publishedLabel(notice, now);
  const expiry = expiryLabel(notice, now);
  const PriorityIcon = priority.icon;
  const CategoryIcon = category?.icon;

  const titleId = useId();
  const bodyId = useId();
  const bodyRef = useRef<HTMLParagraphElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  // Measure the clamped body (and re-measure on resize) to decide whether the
  // toggle is needed. While expanded the clamp is off, so keep the last result.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || isExpanded) return;
    const measure = () => setIsOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isExpanded, notice.body]);

  const hasToggle = isExpanded || isOverflowing || notice.body.length > LONG_BODY_CHARS;

  return (
    <li>
      <article
        aria-labelledby={titleId}
        className={cn(softCardClasses, "relative overflow-hidden p-4 pl-5")}
      >
        <span
          aria-hidden="true"
          className={cn("absolute inset-y-0 left-0 w-1", ACCENT_BAR[priority.tone])}
        />
        <div className="flex gap-3">
          <IconTile icon={priority.icon} tone={priority.tone} size="sm" shape="circle" />

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
              <h4
                id={titleId}
                className="min-w-0 break-words font-display text-base font-semibold leading-snug text-foreground"
              >
                {notice.title}
              </h4>
              <TonePill tone={priority.tone} icon={PriorityIcon} className="shrink-0">
                <span className="sr-only">Priority: </span>
                {priority.label}
              </TonePill>
            </div>

            <div>
              <p
                id={bodyId}
                ref={bodyRef}
                className={cn(
                  "whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground",
                  !isExpanded && "line-clamp-3",
                )}
              >
                {notice.body}
              </p>
              {hasToggle ? (
                <button
                  type="button"
                  onClick={() => setIsExpanded((v) => !v)}
                  aria-expanded={isExpanded}
                  aria-controls={bodyId}
                  className="-my-1 -ml-2 inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isExpanded ? "Show less" : "Read more"}
                  {isExpanded ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="sr-only">: {notice.title}</span>
                </button>
              ) : null}
            </div>

            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {category && CategoryIcon ? (
                <li className="flex items-center gap-1.5">
                  <CategoryIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="sr-only">Category: </span>
                  {category.label}
                </li>
              ) : null}
              <li className="flex min-w-0 items-start gap-1.5">
                <Clock className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  Published {published.relative}
                  {published.absolute ? (
                    <>
                      {" · "}
                      <time dateTime={published.iso} className="tabular-nums">
                        {published.absolute}
                      </time>
                    </>
                  ) : null}
                </span>
              </li>
              {expiry ? (
                <li
                  className={cn(
                    "flex items-center gap-1.5",
                    expiry.isSoon && cn("font-medium", toneTextClasses.warning),
                  )}
                >
                  <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <time dateTime={expiry.iso} className="tabular-nums">
                    {expiry.text}
                  </time>
                </li>
              ) : null}
            </ul>
          </div>
        </div>
      </article>
    </li>
  );
}
