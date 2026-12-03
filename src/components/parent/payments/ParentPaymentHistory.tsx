import { forwardRef } from "react";
import { AlertCircle, Download, FlaskConical, Loader2, RotateCw, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentNotice } from "@/components/parent/ui";
import { RECEIVED_PAYMENT_STATUSES, formatFeeDate } from "@/components/student/fees/fee-status";
import {
  PAYMENT_LIMIT,
  type StudentPaymentRow,
} from "@/components/student/fees/useStudentPayments";
import { IconTile, SectionTitle, TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { parentPaymentMode, parentPaymentStatus } from "./payment-labels";

/** Payments shown before "View all" expands the list. */
const COLLAPSED_PAYMENTS = 4;

export interface ParentPaymentHistoryProps {
  payments: StudentPaymentRow[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  downloadingReceiptId: string | null;
  /** Some PDF download is in flight; receipt buttons wait for it. */
  isDownloadLocked: boolean;
  onDownloadReceipt: (paymentId: string) => void;
  /** Controlled by the screen so "Receipts (N)" on an invoice can expand the list before jumping here. */
  isExpanded: boolean;
  onExpand: () => void;
}

/**
 * "Payment history" section: every payment for the child, newest first, with
 * receipt downloads. The ref is the section (tabIndex -1), so the screen can
 * move focus here after scrolling to it.
 */
export const ParentPaymentHistory = forwardRef<HTMLElement, ParentPaymentHistoryProps>(
  function ParentPaymentHistory(
    {
      payments,
      isLoading,
      isError,
      onRetry,
      downloadingReceiptId,
      isDownloadLocked,
      onDownloadReceipt,
      isExpanded,
      onExpand,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const rows = payments ?? [];
    const visible = isExpanded ? rows : rows.slice(0, COLLAPSED_PAYMENTS);
    const hasMore = rows.length > visible.length;

    return (
      <section
        ref={ref}
        tabIndex={-1}
        aria-labelledby="pp-history-heading"
        className="scroll-mt-20 space-y-3 rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <SectionTitle
          id="pp-history-heading"
          title={t("parent.payments.historyTitle")}
          hasAccent={false}
          action={hasMore ? { label: t("parent.payments.viewAll"), onClick: onExpand } : undefined}
        />
        {isLoading ? (
          <ul
            className="space-y-3"
            aria-busy="true"
            aria-label={t("parent.payments.historyLoading")}
          >
            {Array.from({ length: 2 }).map((_, i) => (
              <li key={i} className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
                <Skeleton className="h-9 w-9 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-40" />
                </div>
                <Skeleton className="h-5 w-16" />
              </li>
            ))}
          </ul>
        ) : isError ? (
          <ParentNotice
            icon={AlertCircle}
            tone="danger"
            title={t("parent.payments.historyLoadError")}
            action={
              <Button type="button" variant="outline" className="min-h-10" onClick={onRetry}>
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                {t("parent.frame.retry")}
              </Button>
            }
          />
        ) : rows.length === 0 ? (
          <ParentNotice
            icon={Wallet}
            tone="primary"
            title={t("parent.payments.historyEmptyTitle")}
            body={t("parent.payments.historyEmptyBody")}
          />
        ) : (
          <>
            <ul className="space-y-3">
              {visible.map((p) => (
                <PaymentItem
                  key={p.id}
                  payment={p}
                  isDownloading={downloadingReceiptId === p.id}
                  isDownloadLocked={isDownloadLocked}
                  onDownload={onDownloadReceipt}
                />
              ))}
            </ul>
            {isExpanded && rows.length >= PAYMENT_LIMIT ? (
              <p className="text-center text-xs text-muted-foreground">
                {t("parent.payments.historyShowingLatest", { count: PAYMENT_LIMIT })}
              </p>
            ) : null}
          </>
        )}
      </section>
    );
  },
);

function PaymentItem({
  payment,
  isDownloading,
  isDownloadLocked,
  onDownload,
}: {
  payment: StudentPaymentRow;
  isDownloading: boolean;
  isDownloadLocked: boolean;
  onDownload: (paymentId: string) => void;
}) {
  const { t } = useTranslation();
  const status = parentPaymentStatus(payment.status, t);
  const isTest = payment.provider === "simulated";
  const when = payment.paid_at ?? payment.created_at;
  const hasReceipt = RECEIVED_PAYMENT_STATUSES.includes(payment.status);

  return (
    <li className={cn(softCardClasses, "p-4")}>
      <div className="flex items-start gap-3">
        <IconTile icon={Wallet} tone={status.tone} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-display text-base font-bold tabular-nums text-foreground">
              {formatInr(payment.amount_paise)}
            </p>
            <TonePill tone={status.tone} icon={status.icon}>
              {status.label}
            </TonePill>
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            <time dateTime={when}>{formatFeeDate(when)}</time> ·{" "}
            {parentPaymentMode(payment.mode, t)}
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {hasReceipt ? t("parent.payments.receiptNo") : t("parent.payments.ref")}{" "}
            <span className="font-mono text-foreground">{payment.payment_number}</span>
            {payment.invoices?.invoice_number ? (
              <>
                {" "}
                · {t("parent.payments.invoiceRef")}{" "}
                <span className="font-mono text-foreground">{payment.invoices.invoice_number}</span>
              </>
            ) : null}
          </p>
          {isTest ? (
            <TonePill tone="warning" icon={FlaskConical} className="mt-2">
              {t("parent.payments.testPayment")}
            </TonePill>
          ) : null}
          {hasReceipt ? (
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="pill"
                className="px-4 aria-disabled:cursor-progress aria-disabled:opacity-70"
                disabled={isDownloadLocked && !isDownloading}
                aria-disabled={isDownloading || undefined}
                onClick={() => {
                  if (isDownloadLocked) return;
                  onDownload(payment.id);
                }}
                aria-label={t("parent.payments.downloadReceiptAria", {
                  number: payment.payment_number,
                })}
                aria-busy={isDownloading}
              >
                {isDownloading ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download aria-hidden="true" />
                )}
                {isDownloading
                  ? t("parent.payments.downloading")
                  : t("parent.payments.downloadReceipt")}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}
