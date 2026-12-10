import {
  AlertTriangle,
  CalendarClock,
  CircleCheck,
  Hourglass,
  type LucideIcon,
} from "lucide-react";

import { AccountantErrorState } from "@/components/accountant/ui";
import { IconTile, toneSolidClasses, type StudentTone } from "@/components/student/ui";
import {
  BriefPanel,
  BriefRowsSkeleton,
  type BriefPanelVariant,
} from "@/components/warden/brief/BriefPanel";
import { formatInr } from "@/lib/finance";
import { sharePct } from "@/lib/property-finance";
import { cn } from "@/lib/utils";

// The same buckets as Reports > Collections & aging and the Admin Revenue page (fn_aging_buckets).
const AGING_BUCKETS: Array<{ key: string; label: string; tone: StudentTone; icon: LucideIcon }> = [
  { key: "current", label: "Not yet due", tone: "success", icon: CircleCheck },
  { key: "0-30", label: "1–30 days overdue", tone: "info", icon: Hourglass },
  { key: "31-60", label: "31–60 days overdue", tone: "warning", icon: Hourglass },
  { key: "60+", label: "60+ days overdue", tone: "danger", icon: AlertTriangle },
];

export interface AgingSummaryPanelProps {
  /** Unpaid balance per bucket, in paise (fn_aging_buckets.aging_paise). */
  buckets: Record<string, number> | undefined;
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  /** "See all" → Reports (unpaid-invoice list by age), only when permitted. */
  canOpenReports: boolean;
  /** "soft" = phone/tablet card (default); "card" = desktop shadcn Card. */
  variant?: BriefPanelVariant;
}

/**
 * Dues by age: every unpaid balance of the property split into the four aging
 * buckets — each row is icon + label + amount (never colour alone), with a
 * thin decorative share bar.
 */
export function AgingSummaryPanel({
  buckets,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  canOpenReports,
  variant = "soft",
}: AgingSummaryPanelProps) {
  const values = AGING_BUCKETS.map((b) => ({ ...b, paise: buckets?.[b.key] ?? 0 }));
  const total = values.reduce((sum, b) => sum + b.paise, 0);

  return (
    <BriefPanel
      icon={CalendarClock}
      tone="warning"
      title="Dues by age"
      description="Unpaid balances by days overdue"
      variant={variant}
      className={variant === "card" ? "h-full" : undefined}
      seeAll={canOpenReports ? { to: "/accountant/reports" } : undefined}
      seeAllLabel="aging report"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={4} />
      ) : isError || !buckets ? (
        <AccountantErrorState
          title="Couldn't load the aging summary"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : (
        <ul className="divide-y divide-border/60">
          {values.map((b) => {
            const width = total > 0 ? (b.paise / total) * 100 : 0;
            return (
              <li key={b.key} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <IconTile icon={b.icon} tone={b.tone} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-sm font-medium text-foreground">{b.label}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                      {formatInr(b.paise)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div
                      className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                      aria-hidden="true"
                    >
                      <div
                        className={cn("h-full rounded-full", toneSolidClasses[b.tone])}
                        style={{ width: `${width}%` }}
                      />
                    </div>
                    <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      {sharePct(b.paise, total)}
                      <span className="sr-only"> of all dues</span>
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </BriefPanel>
  );
}
