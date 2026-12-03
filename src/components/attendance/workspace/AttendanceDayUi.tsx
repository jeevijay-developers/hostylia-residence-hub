import { ChevronLeft, ChevronRight } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DAY_STATUS_LABEL } from "@/lib/attendance-day";
import {
  TODAY_STATUS_META,
  avatarTone,
  initials,
  type TodayStatus,
} from "@/lib/property-attendance";
import { cn, toneClasses } from "@/lib/utils";

/** Status pill: colour + icon + label, never colour alone. */
export function AttendanceDayStatusPill({
  status,
  title,
  className,
}: {
  status: TodayStatus;
  title?: string;
  className?: string;
}) {
  const meta = TODAY_STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium",
        toneClasses[meta.tone],
        className,
      )}
      title={title}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {DAY_STATUS_LABEL[status]}
    </span>
  );
}

export function StudentAvatar({
  id,
  name,
  url,
  className,
}: {
  id: string;
  name: string;
  url?: string;
  className?: string;
}) {
  return (
    <Avatar className={cn("h-9 w-9 shrink-0", className)}>
      {url ? <AvatarImage src={url} alt="" /> : null}
      <AvatarFallback className={cn("text-xs font-semibold", avatarTone(id))}>
        {initials(name) || "S"}
      </AvatarFallback>
    </Avatar>
  );
}

/** 0-based page indexes to show, with null for an ellipsis gap. */
function pageItems(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i);
  if (page < 4) return [0, 1, 2, 3, 4, null, pages - 1];
  if (page > pages - 5) return [0, null, pages - 5, pages - 4, pages - 3, pages - 2, pages - 1];
  return [0, null, page - 1, page, page + 1, null, pages - 1];
}

/** "Showing 1 – 10 of 442 students" + numbered pages (server-side pagination). */
export function NumberedPagination({
  page,
  pageSize,
  total,
  noun = "students",
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  noun?: string;
  onPageChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <p className="tabular-nums">
        Showing {from.toLocaleString("en-IN")} – {to.toLocaleString("en-IN")} of{" "}
        {total.toLocaleString("en-IN")} {noun}
      </p>
      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8 rounded-lg"
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {pageItems(page, pages).map((p, i) =>
            p === null ? (
              <span key={`gap-${i}`} className="px-1.5" aria-hidden="true">
                …
              </span>
            ) : (
              <Button
                key={p}
                variant={p === page ? "default" : "ghost"}
                size="icon"
                className="h-8 w-8 rounded-lg text-xs tabular-nums"
                onClick={() => onPageChange(p)}
                aria-label={`Page ${p + 1}`}
                aria-current={p === page ? "page" : undefined}
              >
                {p + 1}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8 rounded-lg"
            disabled={page + 1 >= pages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}

/**
 * One-row pager for phone card lists: "1 – 10 of 442" with previous / next
 * (40px tap targets) around "2 / 45". Same server-side paging as
 * NumberedPagination.
 */
export function CompactPagination({
  page,
  pageSize,
  total,
  onPageChange,
  className,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <p className="min-w-0 truncate tabular-nums">
        <span className="font-medium text-foreground">
          {from.toLocaleString("en-IN")} – {to.toLocaleString("en-IN")}
        </span>{" "}
        of {total.toLocaleString("en-IN")}
      </p>
      {pages > 1 ? (
        <nav aria-label="Pagination" className="flex shrink-0 items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-xl"
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-14 text-center text-xs tabular-nums" aria-live="polite">
            <span className="sr-only">Page </span>
            {page + 1} / {pages}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="h-10 w-10 rounded-xl"
            disabled={page + 1 >= pages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
