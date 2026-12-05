import { Clock } from "lucide-react";

import { ActivityTimeline } from "@/components/warden/activity";
import { WardenErrorState } from "@/components/warden/ui";
import type { ActivityItem } from "@/lib/warden-activity";
import { BriefPanel, BriefRowsSkeleton, type BriefPanelVariant } from "./BriefPanel";

const PREVIEW_LIMIT = 5;

/**
 * Newest five of today's activity as a compact timeline, with "See all" to
 * /warden/activity. (Previously "View all" only appeared past five items; it
 * now shows whenever there is any activity, so the full feed and its filter
 * are always one tap away.)
 */
export function BriefRecentActivity({
  items,
  isLoading,
  isError = false,
  isRetrying = false,
  onRetry,
  variant,
}: {
  items: ActivityItem[];
  isLoading: boolean;
  /** A feed source failed: show error + retry, never a misleading empty state. */
  isError?: boolean;
  isRetrying?: boolean;
  onRetry?: () => void;
  /** "card" on desktop (lg+); the phone soft card otherwise. */
  variant?: BriefPanelVariant;
}) {
  return (
    <BriefPanel
      icon={Clock}
      tone="info"
      as="h2"
      title="Recent activity"
      description="Latest updates in your hostel today"
      variant={variant}
      seeAll={items.length > 0 && !isError ? { to: "/warden/activity" } : undefined}
      seeAllLabel="recent activity"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={3} />
      ) : isError ? (
        <WardenErrorState
          title="Couldn't load today's activity"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity yet today.</p>
      ) : (
        <ActivityTimeline items={items.slice(0, PREVIEW_LIMIT)} density="compact" />
      )}
    </BriefPanel>
  );
}
