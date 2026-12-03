import { IconTile } from "@/components/student/ui";
import type { ActivityItem } from "@/lib/warden-activity";
import { cn } from "@/lib/utils";
import { activityMeta, formatActivityTime } from "./activity-meta";

export interface ActivityTimelineProps {
  items: ActivityItem[];
  /** "compact" = tighter rows for the Daily Brief card. */
  density?: "default" | "compact";
  className?: string;
}

/**
 * Vertical timeline of activity items: tinted icon node on a connecting rail,
 * the event type as the row title, its detail and an en-IN time. Plain list
 * semantics (an <ol>, newest first) so screen readers announce the count.
 */
export function ActivityTimeline({ items, density = "default", className }: ActivityTimelineProps) {
  const isCompact = density === "compact";
  return (
    <ol className={cn("relative", className)}>
      {items.map((item, i) => {
        const meta = activityMeta(item.type);
        const isLast = i === items.length - 1;
        return (
          <li
            key={`${item.type}-${item.at}-${i}`}
            className={cn("relative flex gap-3", !isLast && (isCompact ? "pb-3" : "pb-4"))}
          >
            {!isLast ? (
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-[1.125rem] top-10 w-px bg-border"
              />
            ) : null}
            <IconTile icon={meta.icon} tone={meta.tone} size="sm" shape="circle" />
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="truncate text-sm font-semibold text-foreground">{item.type}</p>
                <time
                  dateTime={item.at}
                  className="shrink-0 text-xs tabular-nums text-muted-foreground"
                  suppressHydrationWarning
                >
                  {formatActivityTime(item.at)}
                </time>
              </div>
              {item.detail ? (
                <p
                  className={cn(
                    "mt-0.5 text-sm text-muted-foreground",
                    isCompact ? "line-clamp-1" : "line-clamp-2",
                  )}
                >
                  {item.detail}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
