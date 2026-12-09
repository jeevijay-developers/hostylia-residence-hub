import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronRight,
  CircleCheck,
  Clock,
  MessageSquareWarning,
  type LucideIcon,
} from "lucide-react";

import { complaintPriorityMeta } from "@/components/student/complaints/complaint-priority";
import { IconTile, TonePill, type StudentTone } from "@/components/student/ui";
import { WardenErrorState } from "@/components/warden/ui";
import { slaMeta, type ComplaintWithRelations } from "@/lib/complaint";
import { BriefAllClear, BriefPanel, BriefRowsSkeleton, type BriefPanelVariant } from "./BriefPanel";

const PREVIEW_LIMIT = 3;

const SLA_PILL: Record<
  ReturnType<typeof slaMeta>["tone"],
  { tone: StudentTone; icon: LucideIcon }
> = {
  ok: { tone: "success", icon: Clock },
  warn: { tone: "warning", icon: Clock },
  breach: { tone: "danger", icon: AlertTriangle },
  done: { tone: "success", icon: CircleCheck },
};

export interface PendingComplaintsPanelProps {
  /** Pending complaints, already sorted by SLA due time (soonest first); may be the first page only. */
  complaints: ComplaintWithRelations[];
  /** Exact number pending, when `complaints` is only the first page. Defaults to its length. */
  total?: number;
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  /** "card" on desktop (lg+); the phone soft card otherwise. */
  variant?: BriefPanelVariant;
}

/**
 * Daily Brief priority: the pending complaints closest to (or past) their SLA,
 * each with priority (signal icon + label) and SLA countdown (icon + label).
 * A row opens that complaint on the Complaints screen.
 */
export function PendingComplaintsPanel({
  complaints,
  total,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  variant,
}: PendingComplaintsPanelProps) {
  return (
    <BriefPanel
      icon={MessageSquareWarning}
      tone="warning"
      title="Pending complaints"
      description="Closest to their SLA first"
      variant={variant}
      count={isLoading || isError ? null : (total ?? complaints.length)}
      seeAll={{ to: "/warden/complaints", search: { status: "PENDING" } }}
      seeAllLabel="pending complaints"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={3} />
      ) : isError ? (
        <WardenErrorState
          title="Couldn't load complaints"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : complaints.length === 0 ? (
        <BriefAllClear icon={CircleCheck} text="No complaints are waiting to be resolved." />
      ) : (
        <ul className="-mx-2 divide-y divide-border/60">
          {complaints.slice(0, PREVIEW_LIMIT).map((c) => {
            const priority = complaintPriorityMeta(c.priority);
            const sla = slaMeta(c);
            const slaPill = SLA_PILL[sla.tone];
            const where = [
              c.complaint_number,
              c.room_number ? `Room ${c.room_number}` : null,
              c.category_name,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={c.id}>
                <Link
                  to="/warden/complaints"
                  search={{ complaintId: c.id }}
                  className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <IconTile icon={priority.icon} tone={priority.tone} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-foreground">{c.title}</p>
                    <p className="truncate text-xs text-muted-foreground">{where}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <TonePill tone={priority.tone} icon={priority.icon}>
                        {priority.label}
                        <span className="sr-only"> priority</span>
                      </TonePill>
                      <TonePill tone={slaPill.tone} icon={slaPill.icon}>
                        <span suppressHydrationWarning>{sla.label}</span>
                      </TonePill>
                    </div>
                  </div>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </BriefPanel>
  );
}
