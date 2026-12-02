import {
  AlertCircle,
  Download,
  FlaskConical,
  Info,
  Loader2,
  ReceiptText,
  RotateCw,
  Wallet,
  X,
} from "lucide-react";

import { IconTile, TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import {
  RECEIVED_PAYMENT_STATUSES,
  formatFeeDate,
  paymentModeLabel,
  paymentStatusPresentation,
} from "./fee-status";
import { useStudentPayments, PAYMENT_LIMIT, type StudentPaymentRow } from "./useStudentPayments";

export type PaymentSheetMode = "history" | "receipts";

/** Narrows the Receipts sheet to one invoice (opened from an invoice row with several receipts). */
export interface ReceiptInvoiceFilter {
  id: string;
  invoiceNumber: string;
}

/** Shared receipt-download state (one useReceiptDownload() for the whole Fees screen). */
export interface ReceiptDownloadControl {
  downloadingId: string | null;
  download: (paymentId: string) => void;
}

const COPY: Record<PaymentSheetMode, { title: string; description: string; empty: string }> = {
  history: {
    title: "Payment History",
    description: "Every payment made against your hostel invoices, newest first.",
    empty: "No payments yet.",
  },
  receipts: {
    title: "Receipts",
    description: "A receipt is issued for every successful payment.",
    empty: "No receipts yet. A receipt appears here after your first successful payment.",
  },
};

export function PaymentHistorySheet({
  studentId,
  mode,
  open,
  onOpenChange,
  receiptDownload,
  invoiceFilter = null,
  onClearInvoiceFilter,
}: {
  studentId: string;
  mode: PaymentSheetMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  receiptDownload: ReceiptDownloadControl;
  invoiceFilter?: ReceiptInvoiceFilter | null;
  onClearInvoiceFilter?: () => void;
}) {
  const isMobile = useIsMobile();
  const q = useStudentPayments(studentId, open);
  const copy = COPY[mode];
  const activeFilter = mode === "receipts" ? invoiceFilter : null;
  const rows = (q.data ?? []).filter(
    (p) =>
      (mode === "history" || RECEIVED_PAYMENT_STATUSES.includes(p.status)) &&
      (!activeFilter || p.invoice_id === activeFilter.id),
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-4 overflow-y-auto",
          isMobile ? "max-h-[85vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        {/* Outside the sheet the page is aria-hidden, so the sheet announces its own downloads. */}
        <span className="sr-only" role="status" aria-live="polite">
          {receiptDownload.downloadingId ? "Downloading receipt…" : ""}
        </span>
        <SheetHeader className="text-left">
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription>{copy.description}</SheetDescription>
        </SheetHeader>

        {mode === "receipts" ? (
          <p className="flex items-start gap-2 rounded-xl border border-info/20 bg-info/5 p-3 text-sm text-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
            <span>Download a PDF receipt for any successful payment.</span>
          </p>
        ) : null}

        {activeFilter ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/50 py-1 pr-1 pl-3 text-sm">
            <p className="min-w-0 text-muted-foreground">
              Invoice{" "}
              <span className="font-mono text-foreground [overflow-wrap:anywhere]">
                {activeFilter.invoiceNumber}
              </span>
            </p>
            {onClearInvoiceFilter ? (
              <Button
                type="button"
                variant="ghost"
                className="shrink-0 px-3"
                onClick={onClearInvoiceFilter}
                aria-label="Show all receipts"
              >
                <X aria-hidden="true" />
                Show all
              </Button>
            ) : null}
          </div>
        ) : null}

        {q.isLoading ? (
          <ul className="space-y-3" aria-busy="true" aria-label="Loading payments">
            {Array.from({ length: 3 }).map((_, i) => (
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
        ) : q.isError ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-8 text-center">
            <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">We couldn't load your payments.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
              <RotateCw aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            {activeFilter ? "No receipts for this invoice yet." : copy.empty}
          </p>
        ) : (
          <ul className="space-y-3">
            {rows.map((p) => (
              <PaymentItem
                key={p.id}
                payment={p}
                mode={mode}
                downloadingId={receiptDownload.downloadingId}
                onDownload={receiptDownload.download}
              />
            ))}
            {(q.data?.length ?? 0) >= PAYMENT_LIMIT ? (
              <li className="text-center text-xs text-muted-foreground">
                Showing your latest {PAYMENT_LIMIT} payments.
              </li>
            ) : null}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}

function PaymentItem({
  payment,
  mode,
  downloadingId,
  onDownload,
}: {
  payment: StudentPaymentRow;
  mode: PaymentSheetMode;
  downloadingId: string | null;
  onDownload: (paymentId: string) => void;
}) {
  const status = paymentStatusPresentation(payment.status);
  const isTest = payment.provider === "simulated";
  const when = payment.paid_at ?? payment.created_at;
  const hasReceipt = RECEIVED_PAYMENT_STATUSES.includes(payment.status);
  const isDownloading = downloadingId === payment.id;
  return (
    <li className={cn(softCardClasses, "p-4")}>
      <div className="flex items-start gap-3">
        <IconTile icon={mode === "receipts" ? ReceiptText : Wallet} tone={status.tone} size="sm" />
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
            <time dateTime={when}>{formatFeeDate(when)}</time> · {paymentModeLabel(payment.mode)}
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {hasReceipt ? "Receipt no." : "Ref."}{" "}
            <span className="font-mono text-foreground">{payment.payment_number}</span>
            {payment.invoices?.invoice_number ? (
              <>
                {" "}
                · Invoice{" "}
                <span className="font-mono text-foreground">{payment.invoices.invoice_number}</span>
              </>
            ) : null}
          </p>
          {isTest ? (
            <TonePill tone="warning" icon={FlaskConical} className="mt-2">
              Test payment — no real money moved
            </TonePill>
          ) : null}
          {hasReceipt ? (
            <div className="mt-3 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="pill"
                className="px-4 aria-disabled:cursor-progress aria-disabled:opacity-70"
                // One download at a time: the other receipt buttons wait for the one in flight.
                // The busy button stays focusable (aria-disabled) so keyboard focus isn't lost.
                disabled={downloadingId !== null && !isDownloading}
                aria-disabled={isDownloading || undefined}
                onClick={() => {
                  if (downloadingId !== null) return;
                  onDownload(payment.id);
                }}
                aria-label={
                  isDownloading
                    ? `Downloading receipt ${payment.payment_number}`
                    : `Download receipt ${payment.payment_number}`
                }
                aria-busy={isDownloading}
              >
                {isDownloading ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Download aria-hidden="true" />
                )}
                {isDownloading ? "Downloading…" : "Download receipt"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}
