import { FlaskConical, ReceiptText, Wallet } from "lucide-react";

import { AccountantErrorState } from "@/components/accountant/ui";
import { PaymentStatusPill } from "@/components/finance/FinanceStatusPills";
import {
  BriefAllClear,
  BriefPanel,
  BriefRowsSkeleton,
  type BriefPanelVariant,
} from "@/components/warden/brief/BriefPanel";
import { formatInr } from "@/lib/finance";
import { avatarTone, fullDate, humanize, initials } from "@/lib/property-finance";
import { cn } from "@/lib/utils";
import type { RecentPaymentRow } from "./dashboard-queries";

export interface RecentPaymentsPanelProps {
  rows: RecentPaymentRow[];
  isLoading: boolean;
  isError: boolean;
  isRetrying: boolean;
  onRetry: () => void;
  canOpenPayments: boolean;
  as?: "h2" | "h3";
  /** "soft" = phone/tablet card (default); "card" = desktop shadcn Card. */
  variant?: BriefPanelVariant;
}

/**
 * The six most recent payments (any status, newest first — same query as
 * before) as stacked rows that read well on a 360px phone: resident, invoice ·
 * method · date, amount and a friendly status pill (icon + text). Simulated
 * (test) payments keep their "Simulated" badge.
 */
export function RecentPaymentsPanel({
  rows,
  isLoading,
  isError,
  isRetrying,
  onRetry,
  canOpenPayments,
  as,
  variant = "soft",
}: RecentPaymentsPanelProps) {
  return (
    <BriefPanel
      icon={ReceiptText}
      tone="success"
      title="Recent payments"
      description="The latest payments, any status"
      as={as}
      variant={variant}
      className={variant === "card" ? "h-full" : undefined}
      seeAll={canOpenPayments ? { to: "/accountant/payments" } : undefined}
      seeAllLabel="payments"
    >
      {isLoading ? (
        <BriefRowsSkeleton rows={4} />
      ) : isError ? (
        <AccountantErrorState
          title="Couldn't load recent payments"
          onRetry={onRetry}
          isRetrying={isRetrying}
          className="border-0 py-4 shadow-none"
        />
      ) : rows.length === 0 ? (
        <BriefAllClear icon={Wallet} text="No payments recorded yet." />
      ) : (
        <ul className="divide-y divide-border/60">
          {rows.map((p) => {
            const name = p.students?.full_name ?? "Unknown resident";
            const meta = [
              p.invoices?.invoice_number ?? null,
              p.mode ? humanize(p.mode) : null,
              fullDate(p.paid_at ?? p.created_at),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={p.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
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
                  <p className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-semibold text-foreground">{name}</span>
                    {p.provider === "simulated" ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/10 px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                        <FlaskConical className="h-3 w-3" aria-hidden="true" /> Simulated
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{meta}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-sm font-semibold tabular-nums text-foreground">
                    {formatInr(p.amount_paise)}
                  </span>
                  <PaymentStatusPill status={p.status} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </BriefPanel>
  );
}
