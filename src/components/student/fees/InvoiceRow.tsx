import { CreditCard, Download, FileDown, FileText, Loader2, ReceiptText } from "lucide-react";

import { IconTile, TonePill, softCardClasses, toneSurfaceClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import {
  feeCategory,
  formatFeeDate,
  invoiceStatusPresentation,
  isOutstanding,
  type StudentInvoiceRow,
} from "./fee-status";

export interface InvoiceRowProps {
  invoice: StudentInvoiceRow;
  today: string;
  /** Renders the Pay Now button (student may pay and the invoice is payable). */
  showPay: boolean;
  /** Pay Now is visible but locked (e.g. KYC incomplete). */
  isPayDisabled: boolean;
  /** This invoice's checkout is being opened. */
  isPaying: boolean;
  onPay: (invoiceId: string) => void;
  /** Briefly highlights the row after "Pay Fees" / "Next Due" scrolls to it. */
  isHighlighted?: boolean;
  /** Successful payments (receipts) against this invoice; 0 hides the Receipt action. */
  receiptCount?: number;
  /** One receipt: downloads it. Several: opens the Receipts sheet for this invoice. */
  onReceipt?: (invoiceId: string) => void;
  /** This invoice's single receipt is downloading. */
  isReceiptDownloading?: boolean;
  /** Renders the Invoice PDF action. */
  showInvoicePdf?: boolean;
  onInvoicePdf?: (invoiceId: string) => void;
  isInvoiceDownloading?: boolean;
  /** A PDF download is in flight somewhere on the screen; other downloads wait for it. */
  isDownloadLocked?: boolean;
}

const noop = () => {};

/** Disabled look for a busy download button that stays focusable (aria-disabled, not disabled). */
const lockedClasses = "aria-disabled:cursor-progress aria-disabled:opacity-70";

/**
 * One invoice in the Fees list (mockup rows): tinted tile, number, due date, status,
 * amount, then a compact action row: Receipt / Invoice PDF on the left, Pay Now on the right.
 */
export function InvoiceRow({
  invoice,
  today,
  showPay,
  isPayDisabled,
  isPaying,
  onPay,
  isHighlighted = false,
  receiptCount = 0,
  onReceipt = noop,
  isReceiptDownloading = false,
  showInvoicePdf = false,
  onInvoicePdf = noop,
  isInvoiceDownloading = false,
  isDownloadLocked = false,
}: InvoiceRowProps) {
  const hasFooter = showPay || receiptCount > 0 || showInvoicePdf;
  const status = invoiceStatusPresentation(invoice, today);
  const category = feeCategory(invoice, today);
  const outstanding = isOutstanding(invoice);
  const isPartial = outstanding && invoice.balance_paise < invoice.total_paise;
  const amount = outstanding ? invoice.balance_paise : invoice.total_paise;
  const payLabel = isPaying
    ? `Pay Now, opening payment for invoice ${invoice.invoice_number}`
    : `Pay Now, ${formatInr(invoice.balance_paise)} for invoice ${invoice.invoice_number}`;
  const amountLabel = outstanding ? "Balance due" : category === "void" ? "Cancelled" : "Amount";

  return (
    <li
      id={`invoice-${invoice.id}`}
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
            {/* Wraps instead of truncating: the serial suffix is what tells rows apart. */}
            <p className="min-w-0 pt-0.5 font-display text-base font-semibold text-foreground [overflow-wrap:anywhere] sm:pt-1">
              {invoice.invoice_number}
            </p>
            {/* Compact pill on phones so the number keeps most of the row. */}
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
              Due by <time dateTime={invoice.due_date}>{formatFeeDate(invoice.due_date)}</time>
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
                  of {formatInr(invoice.total_paise)}
                </span>
              ) : null}
            </p>
          </div>
        </div>
      </div>

      {hasFooter ? (
        // Secondary downloads wrap as one group; Pay Now drops to its own line, right-aligned,
        // when the row is too narrow for both (rather than reflowing mid-tap).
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
                  // The busy button keeps focus (aria-disabled); other downloads wait their turn.
                  disabled={receiptCount === 1 && isDownloadLocked && !isReceiptDownloading}
                  aria-disabled={isReceiptDownloading || undefined}
                  aria-label={
                    receiptCount === 1
                      ? isReceiptDownloading
                        ? `Receipt, downloading for invoice ${invoice.invoice_number}`
                        : `Receipt for invoice ${invoice.invoice_number}, download PDF`
                      : `Receipts (${receiptCount}) for invoice ${invoice.invoice_number}`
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
                  {receiptCount === 1 ? "Receipt" : `Receipts (${receiptCount})`}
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
                  aria-label={
                    isInvoiceDownloading
                      ? `Invoice PDF, downloading for invoice ${invoice.invoice_number}`
                      : `Invoice PDF for invoice ${invoice.invoice_number}`
                  }
                  aria-busy={isInvoiceDownloading}
                >
                  {isInvoiceDownloading ? (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  ) : (
                    <FileDown aria-hidden="true" />
                  )}
                  Invoice PDF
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
              aria-label={payLabel}
              aria-busy={isPaying}
            >
              {/* Only the icon changes while busy, so the button keeps its width. */}
              {isPaying ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <CreditCard aria-hidden="true" />
              )}
              Pay Now
            </Button>
          ) : null}
        </div>
      ) : null}
      {showPay ? (
        // The button is disabled while paying, so announce the change here as well.
        <span className="sr-only" role="status" aria-live="polite">
          {isPaying ? `Opening payment for invoice ${invoice.invoice_number}…` : ""}
        </span>
      ) : null}
    </li>
  );
}
