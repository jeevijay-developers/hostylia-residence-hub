import { ArrowRight, CalendarDays, Hourglass, Loader2, Lock, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TonePill } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { formatFeeDate, invoicePeriodLabel, type StudentInvoiceRow } from "./fee-status";
import { useInvoiceDetail } from "./useInvoiceDetail";

/**
 * "Review payment" before a live charge (mobile ReviewPaymentSheet): the invoice, what was already paid
 * and the amount to pay. Continue creates the checkout order and keeps the dialog busy until checkout
 * opens. Student and parent screens share it.
 */
export function ReviewPaymentDialog({
  invoice,
  isStarting,
  hasUnansweredCheckout,
  onContinue,
  onClose,
}: {
  invoice: StudentInvoiceRow;
  /** The checkout is being opened (Continue spins, the dialog stays open). */
  isStarting: boolean;
  /** A checkout for this invoice was left minutes ago: warn against paying twice. */
  hasUnansweredCheckout: boolean;
  onContinue: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const detailQ = useInvoiceDetail(invoice.id);
  const detail = detailQ.data;
  const period = detail
    ? invoicePeriodLabel(detail.billing_period_start, detail.billing_period_end)
    : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isStarting) onClose();
      }}
    >
      <DialogContent className={cn("max-w-md", isStarting && "[&>button]:hidden")}>
        <DialogHeader>
          <DialogTitle>{t("parent.payments.review.title")}</DialogTitle>
          <DialogDescription>
            {period
              ? t("parent.payments.review.periodFee", { period })
              : t("parent.payments.review.hostelFee")}
            {" · "}
            {invoice.invoice_number}
          </DialogDescription>
        </DialogHeader>

        <TonePill tone="info" icon={CalendarDays} className="justify-self-start">
          {t("parent.payments.dueBy")} {formatFeeDate(invoice.due_date)}
        </TonePill>

        <dl className="space-y-2 rounded-2xl border border-border/80 bg-muted/30 p-4 text-sm">
          <AmountRow
            label={t("parent.payments.review.invoiceAmount")}
            value={formatInr(detail?.total_paise ?? invoice.total_paise)}
          />
          {/* Not in the list row, so it loads with the detail; left out when that fails. */}
          {detail ? (
            <AmountRow
              label={t("parent.payments.review.alreadyPaid")}
              value={formatInr(detail.paid_paise)}
            />
          ) : detailQ.isLoading ? (
            <Skeleton className="h-5 w-full" />
          ) : null}
          <div className="flex items-baseline justify-between gap-4 border-t border-border/80 pt-3">
            <dt className="font-medium text-foreground">
              {t("parent.payments.review.amountToPay")}
            </dt>
            <dd className="font-display text-2xl font-bold tabular-nums text-foreground">
              {formatInr(detail?.balance_paise ?? invoice.balance_paise)}
            </dd>
          </div>
        </dl>

        {hasUnansweredCheckout ? (
          <Note icon={Hourglass} className="border-warning/30 bg-warning/10 text-foreground">
            {t("parent.payments.review.unansweredNote")}
          </Note>
        ) : null}
        <Note icon={Lock} className="border-border/80 text-muted-foreground">
          {t("parent.payments.review.secureNote")}
        </Note>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={onClose} disabled={isStarting}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            onClick={onContinue}
            aria-disabled={isStarting || undefined}
            aria-busy={isStarting}
            className="aria-disabled:cursor-progress aria-disabled:opacity-70"
          >
            {t("parent.payments.review.continue")}
            {isStarting ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <ArrowRight aria-hidden="true" />
            )}
          </Button>
        </DialogFooter>
        <span className="sr-only" role="status" aria-live="polite">
          {isStarting ? t("parent.payments.opening", { number: invoice.invoice_number }) : ""}
        </span>
      </DialogContent>
    </Dialog>
  );
}

function AmountRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums text-foreground">{value}</dd>
    </div>
  );
}

function Note({
  icon: Icon,
  className,
  children,
}: {
  icon: LucideIcon;
  className: string;
  children: string;
}) {
  return (
    <p className={cn("flex items-start gap-2 rounded-xl border px-3 py-2 text-sm", className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}
