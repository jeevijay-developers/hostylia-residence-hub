import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  CalendarDays,
  ChevronRight,
  FileText,
  Info,
  RotateCw,
  ShieldAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentNotice, parentColumnClasses, parentSplitClasses } from "@/components/parent/ui";
import {
  RECEIVED_PAYMENT_STATUSES,
  feeCategory,
  formatFeeDate,
  isOutstanding,
  isOverdue,
  istToday,
  matchesFilter,
  type FeeFilter,
  type StudentInvoiceRow,
} from "@/components/student/fees/fee-status";
import { usePayInvoice } from "@/components/student/fees/usePayInvoice";
import { useStudentInvoices } from "@/components/student/fees/useStudentInvoices";
import { useStudentPayments } from "@/components/student/fees/useStudentPayments";
import {
  IconTile,
  SegmentedTabs,
  softCardClasses,
  toneSurfaceClasses,
  type SegmentedTabItem,
} from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { EasebuzzResult } from "@/lib/easebuzz-result";
import { useInvoicePdfDownload, useReceiptDownload } from "@/lib/finance-downloads";
import { formatInr } from "@/lib/finance";
import { useKycComplete } from "@/lib/kyc";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { ParentFeesHero, type ParentFeesHeroState } from "./ParentFeesHero";
import { ParentInvoiceRow } from "./ParentInvoiceRow";
import { ParentPaymentHistory } from "./ParentPaymentHistory";

const byDueDate = (a: StudentInvoiceRow, b: StudentInvoiceRow) =>
  a.due_date.localeCompare(b.due_date);

interface InvoiceReceipts {
  latestPaymentId: string;
  count: number;
}

/**
 * Parent Payments screen, rendered inside ParentPageFrame with
 * `can_view_finance` (what invoices_parent_read / payments_student_read check
 * via is_viewing_parent). Paying is a separate flag: Pay Now only renders when
 * `child.can_pay_fees` is on, locked until the child's KYC is verified. The pay
 * flow (review → checkout → confirmation) is usePayInvoice, shared with the
 * student Fees screen; an invoice only turns paid once the server has recorded
 * the Easebuzz payment.
 *
 * Desktop (`lg`): invoices and payment history fill the main column; the dues
 * summary, pay notes and next-due strip sit in the side column. Phones keep
 * summary, notes, invoices, next due, history (via `order-*`).
 */
export function ParentPaymentsScreen({
  child,
  returnedPayment,
  onReturnHandled,
}: {
  child: ParentChild;
  /** `?payment=` after Easebuzz's hosted page. */
  returnedPayment?: EasebuzzResult;
  onReturnHandled: () => void;
}) {
  const { t } = useTranslation();
  const studentId = child.student_id;
  const canPay = child.can_pay_fees;
  const firstName = child.student_name.trim().split(/\s+/)[0] || child.student_name;
  const { complete: kycComplete, isLoading: isKycLoading } = useKycComplete(studentId);
  const invoicesQ = useStudentInvoices(studentId);
  const paymentsQ = useStudentPayments(studentId, true);
  const today = istToday();

  const [filter, setFilter] = useState<FeeFilter>("all");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<string | null>(null);
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);
  const [historyJump, setHistoryJump] = useState(0);
  const historyRef = useRef<HTMLElement>(null);

  const rows = useMemo(() => invoicesQ.data ?? [], [invoicesQ.data]);
  const receiptDownload = useReceiptDownload();
  const invoicePdfDownload = useInvoicePdfDownload();
  const isDownloadLocked =
    receiptDownload.downloadingId !== null || invoicePdfDownload.downloadingId !== null;

  const receiptsByInvoice = useMemo(() => {
    const map = new Map<string, InvoiceReceipts>();
    for (const p of paymentsQ.data ?? []) {
      if (!p.invoice_id || !RECEIVED_PAYMENT_STATUSES.includes(p.status)) continue;
      const entry = map.get(p.invoice_id);
      if (entry) entry.count += 1;
      else map.set(p.invoice_id, { latestPaymentId: p.id, count: 1 });
    }
    return map;
  }, [paymentsQ.data]);

  const summary = useMemo(() => {
    const outstanding = rows.filter(isOutstanding);
    const overdue = outstanding.filter((r) => isOverdue(r, today));
    const pending = outstanding.filter((r) => !isOverdue(r, today));
    const upcoming = pending.filter((r) => r.due_date.slice(0, 10) >= today).sort(byDueDate);
    return {
      totalDuePaise: outstanding.reduce((sum, r) => sum + r.balance_paise, 0),
      overdueCount: overdue.length,
      pendingCount: pending.length,
      nextDue: upcoming[0] ?? null,
    };
  }, [rows, today]);

  const payFlow = usePayInvoice({
    studentId,
    payer: "guardian",
    returned: returnedPayment,
    onReturnHandled,
  });

  /** Brings one invoice into view (switching the filter if it is hidden). */
  const showInvoice = (invoiceId: string) => {
    const row = rows.find((r) => r.id === invoiceId);
    if (!row) return;
    if (!matchesFilter(row, filter, today)) {
      const category = feeCategory(row, today);
      setFilter(category === "void" ? "all" : category);
    }
    setScrollTarget(invoiceId);
  };

  useEffect(() => {
    if (!scrollTarget) return;
    const frame = window.requestAnimationFrame(() => {
      const el = document.getElementById(`parent-invoice-${scrollTarget}`);
      setScrollTarget(null);
      if (!el) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      setHighlightedId(scrollTarget);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollTarget]);

  useEffect(() => {
    if (!highlightedId) return;
    const id = window.setTimeout(() => setHighlightedId(null), 2000);
    return () => window.clearTimeout(id);
  }, [highlightedId]);

  /**
   * One receipt: download it. Several: expand Payment history (so none of them
   * sits behind "View all"), then scroll to it and move focus there.
   */
  const handleInvoiceReceipt = (invoiceId: string) => {
    const receipts = receiptsByInvoice.get(invoiceId);
    if (!receipts) return;
    if (receipts.count === 1) {
      void receiptDownload.download(
        receipts.latestPaymentId,
        t("parent.payments.receiptDownloadError"),
      );
      return;
    }
    setIsHistoryExpanded(true);
    setHistoryJump((n) => n + 1);
  };

  // Runs after the expanded history has rendered.
  useEffect(() => {
    if (historyJump === 0) return;
    const frame = window.requestAnimationFrame(() => {
      const el = historyRef.current;
      if (!el) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      el.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [historyJump]);

  let heroState: ParentFeesHeroState;
  if (invoicesQ.isLoading) heroState = { kind: "loading" };
  else if (invoicesQ.isError)
    heroState = { kind: "error", onRetry: () => void invoicesQ.refetch() };
  else
    heroState = {
      kind: "ready",
      totalDuePaise: summary.totalDuePaise,
      overdueCount: summary.overdueCount,
      pendingCount: summary.pendingCount,
    };

  const hasData = invoicesQ.isSuccess;
  const hasDue = hasData && summary.totalDuePaise > 0;

  const tabItems: ReadonlyArray<SegmentedTabItem<FeeFilter>> = (
    ["all", "paid", "pending", "overdue"] as const
  ).map((value) => ({
    value,
    label: t(`parent.payments.tabs.${value}`),
    count: hasData ? rows.filter((r) => matchesFilter(r, value, today)).length : null,
  }));
  const visible = rows.filter((r) => matchesFilter(r, filter, today));

  let listBody: ReactNode;
  if (invoicesQ.isLoading) {
    listBody = (
      <ul className="space-y-3" aria-busy="true" aria-label={t("parent.payments.loading")}>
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
  } else if (invoicesQ.isError) {
    listBody = (
      <ParentNotice
        icon={AlertCircle}
        tone="danger"
        title={t("parent.payments.loadErrorTitle")}
        body={t("parent.frame.loadErrorBody")}
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => void invoicesQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("parent.frame.retry")}
          </Button>
        }
      />
    );
  } else if (rows.length === 0 || visible.length === 0) {
    listBody = (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-10 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-primary/10 text-primary">
          <FileText className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="font-medium text-foreground">
          {rows.length === 0
            ? t("parent.payments.emptyTitle")
            : t(`parent.payments.emptyFilter.${filter}`)}
        </p>
        {rows.length === 0 ? (
          <p className="max-w-xs text-sm text-muted-foreground">{t("parent.payments.emptyBody")}</p>
        ) : null}
      </div>
    );
  } else {
    listBody = (
      <ul className="space-y-3">
        {visible.map((invoice) => {
          const receipts = receiptsByInvoice.get(invoice.id);
          return (
            <ParentInvoiceRow
              key={invoice.id}
              invoice={invoice}
              today={today}
              // Same rule as the old InvoiceList: can_pay_fees, balance > 0, not VOID.
              showPay={canPay && isOutstanding(invoice)}
              // KYC not verified, or a checkout is being opened or confirmed.
              isPayDisabled={!kycComplete || payFlow.isBusy}
              isPaying={payFlow.payingId === invoice.id}
              onPay={() => payFlow.pay(invoice)}
              isHighlighted={highlightedId === invoice.id}
              receiptCount={receipts?.count ?? 0}
              onReceipt={handleInvoiceReceipt}
              isReceiptDownloading={
                !!receipts &&
                receipts.count === 1 &&
                receiptDownload.downloadingId === receipts.latestPaymentId
              }
              showInvoicePdf={invoice.status !== "VOID"}
              onInvoicePdf={(id) =>
                void invoicePdfDownload.download(id, t("parent.payments.invoiceDownloadError"))
              }
              isInvoiceDownloading={invoicePdfDownload.downloadingId === invoice.id}
              isDownloadLocked={isDownloadLocked}
            />
          );
        })}
      </ul>
    );
  }

  const downloadStatus = receiptDownload.downloadingId
    ? t("parent.payments.downloadingReceipt")
    : invoicePdfDownload.downloadingId
      ? t("parent.payments.downloadingInvoice")
      : "";

  const hasNotes = canPay ? hasDue && (kycComplete || !isKycLoading) : hasDue;

  return (
    <div className={parentSplitClasses}>
      <span className="sr-only" role="status" aria-live="polite">
        {downloadStatus}
      </span>

      <div className={parentColumnClasses.side}>
        <div className="order-1 lg:order-none">
          <ParentFeesHero state={heroState} childName={firstName} />
        </div>

        {hasNotes ? (
          <div className="order-2 space-y-5 lg:order-none">
            {canPay && hasDue && !isKycLoading && !kycComplete ? (
              <ParentNotice
                icon={ShieldAlert}
                tone="warning"
                title={t("parent.payments.kycTitle")}
                body={t("parent.payments.kycBody", { name: firstName })}
              />
            ) : null}
            {!canPay && hasDue ? (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {t("parent.payments.payNotEnabled")}
              </p>
            ) : null}
            {canPay && hasDue && kycComplete ? (
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                {t("parent.payments.confirmNote")}
              </p>
            ) : null}
          </div>
        ) : null}

        {hasData && summary.nextDue ? (
          <div className="order-4 lg:order-none">
            <NextDueStrip invoice={summary.nextDue} onShow={showInvoice} />
          </div>
        ) : null}
      </div>

      <div className={parentColumnClasses.main}>
        <section
          aria-labelledby="pp-invoices-heading"
          className={cn(softCardClasses, "order-3 p-3 sm:p-4 lg:order-none")}
        >
          <h2 id="pp-invoices-heading" className="sr-only">
            {t("parent.payments.invoicesTitle")}
          </h2>
          <SegmentedTabs
            value={filter}
            onValueChange={setFilter}
            items={tabItems}
            label={t("parent.payments.filterLabel")}
            countsFrom="sm"
            variant="plain"
            className="mb-3"
          />
          {listBody}
        </section>

        <div className="order-5 lg:order-none">
          <ParentPaymentHistory
            ref={historyRef}
            isExpanded={isHistoryExpanded}
            onExpand={() => setIsHistoryExpanded(true)}
            payments={paymentsQ.data}
            isLoading={paymentsQ.isLoading}
            isError={paymentsQ.isError}
            onRetry={() => void paymentsQ.refetch()}
            downloadingReceiptId={receiptDownload.downloadingId}
            isDownloadLocked={isDownloadLocked}
            onDownloadReceipt={(id) =>
              void receiptDownload.download(id, t("parent.payments.receiptDownloadError"))
            }
          />
        </div>
      </div>

      {payFlow.element}
    </div>
  );
}

function NextDueStrip({
  invoice,
  onShow,
}: {
  invoice: StudentInvoiceRow;
  onShow: (invoiceId: string) => void;
}) {
  const { t } = useTranslation();
  const amount = formatInr(invoice.balance_paise);
  const date = formatFeeDate(invoice.due_date);
  return (
    <button
      type="button"
      onClick={() => onShow(invoice.id)}
      className={cn(
        softCardClasses,
        toneSurfaceClasses.primary,
        "flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
      aria-label={t("parent.payments.nextDueAria", {
        amount,
        date,
        number: invoice.invoice_number,
      })}
    >
      <IconTile icon={CalendarDays} tone="primary" shape="circle" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted-foreground">{t("parent.payments.nextDue")}</span>
        <span className="mt-0.5 block truncate text-base text-foreground">
          <span className="font-display font-bold tabular-nums">{amount}</span>{" "}
          {t("parent.payments.nextDueOn", { date })}
        </span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
    </button>
  );
}
