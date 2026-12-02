import type { ReactNode } from "react";
import { AlertCircle, FileText, RotateCw } from "lucide-react";

import { SegmentedTabs, softCardClasses, type SegmentedTabItem } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { isOutstanding, matchesFilter, type FeeFilter, type StudentInvoiceRow } from "./fee-status";
import { InvoiceRow } from "./InvoiceRow";

const FILTER_LABEL: Record<FeeFilter, string> = {
  all: "All Fees",
  paid: "Paid",
  pending: "Pending",
  overdue: "Overdue",
};

const EMPTY_FILTER_TEXT: Record<FeeFilter, string> = {
  all: "No invoices yet.",
  paid: "No paid invoices yet.",
  pending: "Nothing pending right now.",
  overdue: "Nothing overdue. You're on time.",
};

export interface InvoicesCardProps {
  rows: StudentInvoiceRow[] | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  /** KYC not verified: invoices are hidden by RLS until it is, so don't claim "no invoices". */
  isKycLocked: boolean;
  filter: FeeFilter;
  onFilterChange: (filter: FeeFilter) => void;
  today: string;
  canPay: boolean;
  isPayLocked: boolean;
  payingId: string | null;
  onPay: (invoiceId: string) => void;
  highlightedId: string | null;
  /** Successful payments per invoice id (newest first) — drives the Receipt action. */
  receiptsByInvoice: ReadonlyMap<string, InvoiceReceipts>;
  onReceipt: (invoiceId: string) => void;
  /** Payment id whose receipt is downloading (useReceiptDownload). */
  downloadingReceiptId: string | null;
  onInvoicePdf: (invoiceId: string) => void;
  /** Invoice id whose PDF is downloading (useInvoicePdfDownload). */
  downloadingInvoiceId: string | null;
}

export interface InvoiceReceipts {
  /** Newest successful payment against the invoice. */
  latestPaymentId: string;
  count: number;
}

/** The status-filtered invoice list card (mockup middle section). */
export function InvoicesCard({
  rows,
  isLoading,
  isError,
  onRetry,
  isKycLocked,
  filter,
  onFilterChange,
  today,
  canPay,
  isPayLocked,
  payingId,
  onPay,
  highlightedId,
  receiptsByInvoice,
  onReceipt,
  downloadingReceiptId,
  onInvoicePdf,
  downloadingInvoiceId,
}: InvoicesCardProps) {
  const isDownloadLocked = downloadingReceiptId !== null || downloadingInvoiceId !== null;
  const all = rows ?? [];
  const hasData = !isLoading && !isError && !isKycLocked;
  const count = (f: FeeFilter) =>
    hasData ? all.filter((r) => matchesFilter(r, f, today)).length : null;
  const items: ReadonlyArray<SegmentedTabItem<FeeFilter>> = (
    ["all", "paid", "pending", "overdue"] as const
  ).map((value) => ({ value, label: FILTER_LABEL[value], count: count(value) }));
  const visible = all.filter((r) => matchesFilter(r, filter, today));

  let body: ReactNode;
  if (isLoading) {
    body = (
      <ul className="space-y-3" aria-busy="true" aria-label="Loading invoices">
        {Array.from({ length: 3 }).map((_, i) => (
          <li key={i} className={cn(softCardClasses, "p-4 sm:p-5")}>
            <div className="flex items-start gap-3">
              <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="flex justify-between gap-2">
                  <Skeleton className="h-5 w-32" />
                  <Skeleton className="h-6 w-20 rounded-full" />
                </div>
                <div className="flex justify-between gap-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-6 w-24" />
                </div>
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (isError) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-8 text-center">
        <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="text-sm font-medium text-foreground">We couldn't load your invoices.</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          <RotateCw aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  } else if (isKycLocked) {
    body = (
      <EmptyInvoices
        title="Fees are locked until KYC is verified"
        description="Your invoices and payments will show here once the hostel verifies your KYC documents."
      />
    );
  } else if (all.length === 0) {
    body = (
      <EmptyInvoices
        title="No invoices yet"
        description="Fees invoiced by your hostel will appear here."
      />
    );
  } else if (visible.length === 0) {
    body = <EmptyInvoices title={EMPTY_FILTER_TEXT[filter]} />;
  } else {
    body = (
      <ul className="space-y-3">
        {visible.map((invoice) => {
          const payable = isOutstanding(invoice);
          const receipts = receiptsByInvoice.get(invoice.id);
          return (
            <InvoiceRow
              key={invoice.id}
              invoice={invoice}
              today={today}
              showPay={canPay && payable}
              isPayDisabled={isPayLocked}
              isPaying={payingId === invoice.id}
              onPay={onPay}
              isHighlighted={highlightedId === invoice.id}
              receiptCount={receipts?.count ?? 0}
              onReceipt={onReceipt}
              isReceiptDownloading={
                !!receipts &&
                receipts.count === 1 &&
                downloadingReceiptId === receipts.latestPaymentId
              }
              // Cancelled invoices are not payable and have nothing useful to print.
              showInvoicePdf={invoice.status !== "VOID"}
              onInvoicePdf={onInvoicePdf}
              isInvoiceDownloading={downloadingInvoiceId === invoice.id}
              isDownloadLocked={isDownloadLocked}
            />
          );
        })}
      </ul>
    );
  }

  return (
    <section
      aria-labelledby="student-invoices-heading"
      className={cn(softCardClasses, "p-3 sm:p-4")}
    >
      <h2 id="student-invoices-heading" className="sr-only">
        Invoices
      </h2>
      <SegmentedTabs
        value={filter}
        onValueChange={onFilterChange}
        items={items}
        label="Filter invoices by status"
        countsFrom="sm"
        variant="plain"
        className="mb-3"
      />
      {body}
    </section>
  );
}

function EmptyInvoices({ title, description }: { title: string; description?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-10 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
        <FileText className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="font-medium text-foreground">{title}</p>
      {description ? <p className="max-w-xs text-sm text-muted-foreground">{description}</p> : null}
    </div>
  );
}
