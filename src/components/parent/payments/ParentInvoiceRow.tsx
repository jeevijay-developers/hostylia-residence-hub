import { CreditCard, Download, FileDown, FileText, Loader2, ReceiptText } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  feeCategory,
  formatFeeDate,
  isOutstanding,
  type StudentInvoiceRow,
} from "@/components/student/fees/fee-status";
import { IconTile, TonePill, softCardClasses, toneSurfaceClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { parentInvoiceStatus } from "./payment-labels";

export interface ParentInvoiceRowProps {
  invoice: StudentInvoiceRow;
  today: string;
  /** Renders Pay Now (parent has `can_pay_fees` and the invoice is payable). */
  showPay: boolean;
  /** Pay Now visible but locked (KYC not verified, or another order is being created). */
  isPayDisabled: boolean;
  isPaying: boolean;
  onPay: (invoiceId: string) => void;
  isHighlighted: boolean;
  /** Successful payments against this invoice; 0 hides the Receipt action. */
  receiptCount: number;
  onReceipt: (invoiceId: string) => void;
  isReceiptDownloading: boolean;
  showInvoicePdf: boolean;
  onInvoicePdf: (invoiceId: string) => void;
  isInvoiceDownloading: boolean;
  /** Some PDF download is in flight; others wait for it. */
  isDownloadLocked: boolean;
}

const lockedClasses = "aria-disabled:cursor-progress aria-disabled:opacity-70";

/**
 * One invoice on the parent Payments screen (same layout as the student Fees
 * row): status tile, number, status pill, due date, amount, then Receipt /
 * Invoice PDF on the left and a compact Pay Now on the right.
 */
export function ParentInvoiceRow({
  invoice,
  today,
  showPay,
  isPayDisabled,
  isPaying,
  onPay,
  isHighlighted,
  receiptCount,
  onReceipt,
  isReceiptDownloading,
  showInvoicePdf,
  onInvoicePdf,
  isInvoiceDownloading,
  isDownloadLocked,
}: ParentInvoiceRowProps) {
  const { t } = useTranslation();
  const status = parentInvoiceStatus(invoice, today, t);
  const category = feeCategory(invoice, today);
  const outstanding = isOutstanding(invoice);
  const isPartial = outstanding && invoice.balance_paise < invoice.total_paise;
  const amount = outstanding ? invoice.balance_paise : invoice.total_paise;
  const number = invoice.invoice_number;
  const amountLabel = outstanding
    ? t("parent.payments.balanceDue")
    : category === "void"
      ? t("parent.payments.invoiceStatus.cancelled")
      : t("parent.payments.amount");
  const hasFooter = showPay || receiptCount > 0 || showInvoicePdf;

  return (
    <li
      id={`parent-invoice-${invoice.id}`}
      className={cn(
        softCardClasses,
        toneSurfaceClasses[status.tone],
        "scroll-mt-24 p-4 transition-shadow sm:p-5",
        isHighlighted && "ring-2 ring-ring ring-offset-2 ring-offset-background",
      )}
    >
      <div className="flex items-start gap-3">
        <IconTile icon={FileText} tone={status.tone} shape="circle" size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 pt-0.5 font-display text-base font-semibold text-foreground [overflow-wrap:anywhere] sm:pt-1">
              {number}
            </p>
            <TonePill
              tone={status.tone}
              icon={status.icon}
              size="md"
              className="shrink-0 px-2.5 py-0.5 text-xs sm:px-3 sm:py-1 sm:text-sm"
            >
              {status.label}
            </TonePill>
          </div>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
            <p className="text-sm text-muted-foreground">
              {t("parent.payments.dueBy")}{" "}
              <time dateTime={invoice.due_date}>{formatFeeDate(invoice.due_date)}</time>
            </p>
            <p className="ml-auto text-right">
              <span className="sr-only">{amountLabel}: </span>
              <span
                className={cn(
                  "block font-display text-xl font-bold tabular-nums text-foreground sm:text-2xl",
                  category === "void" && "text-muted-foreground line-through",
                )}
              >
                {formatInr(amount)}
              </span>
              {isPartial ? (
                <span className="block text-xs text-muted-foreground">
                  {t("parent.payments.ofTotal", { total: formatInr(invoice.total_paise) })}
                </span>
              ) : null}
            </p>
          </div>
        </div>
      </div>

      {hasFooter ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {receiptCount > 0 || showInvoicePdf ? (
            <div className="flex flex-wrap items-center gap-1">
              {receiptCount > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="pill"
                  className={cn("px-3", lockedClasses)}
                  onClick={() => {
                    if (receiptCount === 1 && (isReceiptDownloading || isDownloadLocked)) return;
                    onReceipt(invoice.id);
                  }}
                  disabled={receiptCount === 1 && isDownloadLocked && !isReceiptDownloading}
                  aria-disabled={isReceiptDownloading || undefined}
                  aria-label={
                    receiptCount === 1
                      ? t("parent.payments.receiptAria", { number })
                      : t("parent.payments.receiptsAria", { number, count: receiptCount })
                  }
                  aria-busy={isReceiptDownloading}
                >
                  {isReceiptDownloading ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : receiptCount === 1 ? (
                    <Download aria-hidden="true" />
                  ) : (
                    <ReceiptText aria-hidden="true" />
                  )}
                  {receiptCount === 1
                    ? t("parent.payments.receipt")
                    : t("parent.payments.receipts", { count: receiptCount })}
                </Button>
              ) : null}
              {showInvoicePdf ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="pill"
                  className={cn("px-3", lockedClasses)}
                  onClick={() => {
                    if (isInvoiceDownloading || isDownloadLocked) return;
                    onInvoicePdf(invoice.id);
                  }}
                  disabled={isDownloadLocked && !isInvoiceDownloading}
                  aria-disabled={isInvoiceDownloading || undefined}
                  aria-label={t("parent.payments.invoicePdfAria", { number })}
                  aria-busy={isInvoiceDownloading}
                >
                  {isInvoiceDownloading ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <FileDown aria-hidden="true" />
                  )}
                  {t("parent.payments.invoicePdf")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {showPay ? (
            <Button
              data-pay-button=""
              type="button"
              size="pill"
              className="ml-auto"
              onClick={() => onPay(invoice.id)}
              disabled={isPayDisabled || isPaying}
              aria-label={t("parent.payments.payNowAria", {
                amount: formatInr(invoice.balance_paise),
                number,
              })}
              aria-busy={isPaying}
            >
              {isPaying ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <CreditCard aria-hidden="true" />
              )}
              {t("parent.payments.payNow")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {showPay ? (
        <span className="sr-only" role="status" aria-live="polite">
          {isPaying ? t("parent.payments.opening", { number }) : ""}
        </span>
      ) : null}
    </li>
  );
}
