import { FileText } from "lucide-react";

import { AccountantErrorState } from "@/components/accountant/ui";
import { InvoiceStatusPill } from "@/components/finance/FinanceStatusPills";
import {
  BriefAllClear,
  BriefPanel,
  BriefRowsSkeleton,
  type BriefPanelVariant,
} from "@/components/warden/brief/BriefPanel";
import { formatInr } from "@/lib/finance";
import { avatarTone, fullDate, initials } from "@/lib/property-finance";
import { cn } from "@/lib/utils";
import type { RecentInvoiceRow } from "./dashboard-queries";

export interface RecentInvoicesPanelProps {
  rows: RecentInvoiceRow[];
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  canOpenInvoices: boolean;
  as?: "h2" | "h3";
  /** "soft" = phone/tablet card (default); "card" = desktop shadcn Card. */
  variant?: BriefPanelVariant;
}

/**
 * The six most recently issued invoices (same query as before) as stacked
 * rows: resident, invoice number · due date, total and a friendly status pill
 * (icon + text).
 */
export function RecentInvoicesPanel({
  rows,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  canOpenInvoices,
  as,
  variant = "soft",
}: RecentInvoicesPanelProps) {
  return (
    <BriefPanel
      icon={FileText}
      tone="info"
      title="Recent invoices"
      description="The latest invoices issued"
      as={as}
      variant={variant}
      className={variant === "card" ? "h-full" : undefined}
      seeAll={canOpenInvoices ? { to: "/accountant/invoices" } : undefined}
      seeAllLabel="invoices"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={4} />
      ) : isError ? (
        <AccountantErrorState
          title="Couldn't load recent invoices"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : rows.length === 0 ? (
        <BriefAllClear icon={FileText} text="Invoices will appear here once generated." />
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((r) => {
            const name = r.students?.full_name ?? "Unknown resident";
            return (
              <li key={r.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-semibold",
                    avatarTone(name),
                  )}
                >
                  {initials(name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-foreground">{name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    <span className="font-mono">{r.invoice_number}</span>
                    {r.due_date ? ` · Due ${fullDate(r.due_date)}` : null}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {formatInr(r.total_paise)}
                  </span>
                  <InvoiceStatusPill status={r.status} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </BriefPanel>
  );
}
