import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CreditCard, History, Info, ReceiptText, SlidersHorizontal } from "lucide-react";

import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { QuickActionGrid, QuickActionTile } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { SimulatedPaymentSuccessDialog } from "@/components/finance/SimulatedPaymentSuccessDialog";
import { useInvoicePdfDownload, useReceiptDownload } from "@/lib/finance-downloads";
import { createRazorpayOrder } from "@/lib/finance.functions";
import { useKycComplete } from "@/lib/kyc";
import { cn, getErrorMessage } from "@/lib/utils";
import {
  RECEIVED_PAYMENT_STATUSES,
  feeCategory,
  isOutstanding,
  isOverdue,
  istToday,
  matchesFilter,
  type FeeFilter,
  type StudentInvoiceRow,
} from "./fee-status";
import { FeeDetailsSheet } from "./FeeDetailsSheet";
import { FeesSummaryHero, type FeesSummaryState } from "./FeesSummaryHero";
import { InvoicesCard, type InvoiceReceipts } from "./InvoicesCard";
import { NextDueCard } from "./NextDueCard";
import {
  PaymentHistorySheet,
  type PaymentSheetMode,
  type ReceiptInvoiceFilter,
} from "./PaymentHistorySheet";
import { RAZORPAY_FAILURE_HINT, openRazorpayCheckout } from "./razorpay";
import { useStudentInvoices } from "./useStudentInvoices";
import { useStudentPayments } from "./useStudentPayments";

const byDueDate = (a: StudentInvoiceRow, b: StudentInvoiceRow) =>
  a.due_date.localeCompare(b.due_date);

/**
 * Student Fees screen: Total Due hero, quick actions, status-filtered invoice list
 * with per-invoice Pay Now / Receipt / Invoice PDF, and the Next Due strip. The page
 * title lives in the app top bar (with its back button); the h1 here is sr-only.
 * Receipt and invoice PDFs are drawn in the browser from the same RLS-scoped rows
 * (lib/finance-pdf) — never via generate-receipt, which re-sends receipt notifications. All reads are the student's own
 * RLS-scoped rows; paying goes through createRazorpayOrder (server fn → Edge Function)
 * and an invoice only turns paid once the signed Razorpay webhook confirms it.
 */
export function StudentFeesScreen({ studentId, canPay }: { studentId: string; canPay: boolean }) {
  const qc = useQueryClient();
  const createOrder = useServerFn(createRazorpayOrder);
  const kyc = useKycComplete(studentId);
  const invoicesQ = useStudentInvoices(studentId);
  const today = istToday();

  const [filter, setFilter] = useState<FeeFilter>("all");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<{ id: string; focusPay: boolean } | null>(null);
  const [paymentSheetMode, setPaymentSheetMode] = useState<PaymentSheetMode>("history");
  const [paymentSheetOpen, setPaymentSheetOpen] = useState(false);
  const [receiptFilter, setReceiptFilter] = useState<ReceiptInvoiceFilter | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsInvoiceId, setDetailsInvoiceId] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<{
    amount_paise: number;
    payment_number: string;
  } | null>(null);

  const rows = useMemo(() => invoicesQ.data ?? [], [invoicesQ.data]);
  const isLoading = invoicesQ.isLoading || kyc.isLoading;
  // Invoices are KYC-gated by RLS (can_student_view_finance), so an empty list before KYC
  // is verified means "hidden", not "nothing owed". If rows do come back, show them.
  const isKycLocked = !kyc.isLoading && !kyc.complete && rows.length === 0;

  const receiptDownload = useReceiptDownload();
  const invoicePdfDownload = useInvoicePdfDownload();
  // Same cache entry as the Payment History / Receipts sheets (["student-payments", id]).
  const paymentsQ = useStudentPayments(studentId, rows.length > 0);
  /** Successful payments per invoice; the query is newest first, so the first seen is the latest. */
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
    const overdue = outstanding.filter((r) => isOverdue(r, today)).sort(byDueDate);
    const upcoming = outstanding
      .filter((r) => !isOverdue(r, today) && r.due_date.slice(0, 10) >= today)
      .sort(byDueDate);
    const pending = outstanding.filter((r) => !isOverdue(r, today)).sort(byDueDate);
    return {
      totalDuePaise: outstanding.reduce((sum, r) => sum + r.balance_paise, 0),
      overdueCount: overdue.length,
      pendingCount: pending.length,
      /** Pay Fees target: the oldest overdue invoice, else the soonest pending one. */
      payTarget: overdue[0] ?? pending[0] ?? null,
      nextDue: upcoming[0] ?? null,
    };
  }, [rows, today]);

  /**
   * Re-reads the student's invoices and payments after Razorpay Checkout closes. The
   * signed webhook confirms the payment asynchronously, so read now and twice more
   * shortly after; these are plain RLS reads, never proof of payment.
   */
  const refreshTimers = useRef<number[]>([]);
  useEffect(() => () => refreshTimers.current.forEach((t) => window.clearTimeout(t)), []);
  const refreshFeeData = () => {
    void qc.invalidateQueries({ queryKey: ["student-invoices", studentId] });
    void qc.invalidateQueries({ queryKey: ["student-payments", studentId] });
  };
  const refreshAfterCheckout = () => {
    refreshTimers.current.forEach((t) => window.clearTimeout(t));
    refreshFeeData();
    refreshTimers.current = [4_000, 12_000].map((ms) => window.setTimeout(refreshFeeData, ms));
  };

  const pay = useMutation({
    mutationFn: async (invoiceId: string) => createOrder({ data: { invoice_id: invoiceId } }),
    onSuccess: (out) => {
      if ("simulated" in out) {
        // Simulation mode (payment_simulation_mode feature flag) — no real
        // Razorpay Checkout, a real `payments` row was already inserted server-side.
        setSimResult({ amount_paise: out.amount_paise, payment_number: out.payment_number });
      } else {
        // Open Razorpay checkout. checkout.js is loaded on demand.
        openRazorpayCheckout(out, refreshAfterCheckout).catch((e: unknown) =>
          toast.error(getErrorMessage(e, "We couldn't open the payment window."), {
            description: RAZORPAY_FAILURE_HINT,
          }),
        );
      }
      refreshFeeData();
    },
    onError: (e) =>
      toast.error(getErrorMessage(e, "Online payment isn't available right now."), {
        description: RAZORPAY_FAILURE_HINT,
      }),
  });
  const payingId = pay.isPending ? (pay.variables ?? null) : null;

  /** Brings one invoice into view in the list (switching the filter if it is hidden). */
  const showInvoice = (invoiceId: string, focusPay: boolean) => {
    const row = rows.find((r) => r.id === invoiceId);
    if (!row) return;
    if (!matchesFilter(row, filter, today)) {
      const category = feeCategory(row, today);
      setFilter(category === "void" ? "all" : category);
    }
    setScrollTarget({ id: invoiceId, focusPay });
  };

  useEffect(() => {
    if (!scrollTarget) return;
    const frame = window.requestAnimationFrame(() => {
      const el = document.getElementById(`invoice-${scrollTarget.id}`);
      setScrollTarget(null);
      if (!el) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      if (scrollTarget.focusPay) {
        el.querySelector<HTMLButtonElement>("button[data-pay-button]")?.focus({
          preventScroll: true,
        });
      }
      setHighlightedId(scrollTarget.id);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollTarget]);

  useEffect(() => {
    if (!highlightedId) return;
    const t = window.setTimeout(() => setHighlightedId(null), 2000);
    return () => window.clearTimeout(t);
  }, [highlightedId]);

  const openPaymentSheet = (mode: PaymentSheetMode, filter: ReceiptInvoiceFilter | null = null) => {
    setPaymentSheetMode(mode);
    setReceiptFilter(filter);
    setPaymentSheetOpen(true);
  };

  /** One receipt: download it straight away. Several: list them in the Receipts sheet. */
  const handleInvoiceReceipt = (invoiceId: string) => {
    const receipts = receiptsByInvoice.get(invoiceId);
    if (!receipts) return;
    if (receipts.count === 1) {
      void receiptDownload.download(receipts.latestPaymentId);
      return;
    }
    const invoice = rows.find((r) => r.id === invoiceId);
    openPaymentSheet("receipts", {
      id: invoiceId,
      invoiceNumber: invoice?.invoice_number ?? "",
    });
  };

  const openDetails = () => {
    setDetailsInvoiceId((current) =>
      current && rows.some((r) => r.id === current)
        ? current
        : (summary.payTarget?.id ?? rows[0]?.id ?? null),
    );
    setDetailsOpen(true);
  };

  let heroState: FeesSummaryState;
  if (isLoading) heroState = { kind: "loading" };
  else if (invoicesQ.isError)
    heroState = { kind: "error", onRetry: () => void invoicesQ.refetch() };
  else if (isKycLocked) heroState = { kind: "kyc-locked" };
  else
    heroState = {
      kind: "ready",
      totalDuePaise: summary.totalDuePaise,
      overdueCount: summary.overdueCount,
      pendingCount: summary.pendingCount,
    };

  const hasData = !isLoading && !invoicesQ.isError && !isKycLocked;
  const payDisabledReason = !canPay
    ? "Online payment isn't enabled for your account."
    : !kyc.complete
      ? "Complete your KYC to pay online."
      : !summary.payTarget
        ? "Nothing to pay right now."
        : undefined;

  // Download buttons stay focusable while busy (aria-disabled), so announce progress here.
  const downloadStatus = receiptDownload.downloadingId
    ? "Downloading receipt…"
    : invoicePdfDownload.downloadingId
      ? `Downloading invoice ${
          rows.find((r) => r.id === invoicePdfDownload.downloadingId)?.invoice_number ?? ""
        } PDF…`
      : "";

  return (
    // No horizontal padding: the student shell already provides the page gutter (as on Home).
    // Desktop (`lg`): hero, actions, notes and Next Due in the side column, the
    // invoice list in the main column (the parent Payments split). Phones keep
    // hero, actions, notes, invoices, Next Due via `order-*`.
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)}>
      <span className="sr-only" role="status" aria-live="polite">
        {downloadStatus}
      </span>
      <div className={parentColumnClasses.side}>
        <div className="order-1 lg:order-none">
          <FeesSummaryHero state={heroState} />
        </div>

        <QuickActionGrid label="Fee actions" className="order-2 lg:order-none">
          <QuickActionTile
            icon={CreditCard}
            label="Pay Fees"
            isActive
            disabled={!hasData || !!payDisabledReason}
            title={payDisabledReason}
            onClick={() => {
              if (summary.payTarget) showInvoice(summary.payTarget.id, true);
            }}
          />
          <QuickActionTile
            icon={ReceiptText}
            label="Receipts"
            disabled={isKycLocked}
            onClick={() => openPaymentSheet("receipts")}
          />
          <QuickActionTile
            icon={History}
            label="Payment History"
            disabled={isKycLocked}
            onClick={() => openPaymentSheet("history")}
          />
          <QuickActionTile
            icon={SlidersHorizontal}
            label="Fee Details"
            disabled={!hasData || rows.length === 0}
            onClick={openDetails}
          />
        </QuickActionGrid>

        {!kyc.isLoading && !kyc.complete ? (
          <div className="order-3 lg:order-none">
            <KycGateNotice message="Complete your KYC to view and pay your fees online." />
          </div>
        ) : null}
        {!canPay && hasData && summary.totalDuePaise > 0 ? (
          <p className="order-3 flex items-start gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground lg:order-none">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Online payment isn't enabled for your account. Please pay at the hostel office.
          </p>
        ) : null}

        {hasData && summary.nextDue ? (
          <div className="order-5 lg:order-none">
            <NextDueCard invoice={summary.nextDue} onShow={(id) => showInvoice(id, false)} />
          </div>
        ) : null}
      </div>

      <div className={parentColumnClasses.main}>
        <div className="order-4 lg:order-none">
          <InvoicesCard
            rows={invoicesQ.data}
            isLoading={isLoading}
            isError={invoicesQ.isError}
            onRetry={() => void invoicesQ.refetch()}
            isKycLocked={isKycLocked}
            filter={filter}
            onFilterChange={setFilter}
            today={today}
            canPay={canPay}
            // While one order is being created, lock every other Pay Now too: each call
            // would open its own checkout, and the server-side reuse of a PENDING order
            // is not atomic. Only the clicked row shows the spinner (payingId).
            isPayLocked={!kyc.complete || pay.isPending}
            payingId={payingId}
            onPay={(id) => {
              if (!pay.isPending) pay.mutate(id);
            }}
            highlightedId={highlightedId}
            receiptsByInvoice={receiptsByInvoice}
            onReceipt={handleInvoiceReceipt}
            downloadingReceiptId={receiptDownload.downloadingId}
            onInvoicePdf={(id) => void invoicePdfDownload.download(id)}
            downloadingInvoiceId={invoicePdfDownload.downloadingId}
          />
        </div>
      </div>

      <PaymentHistorySheet
        studentId={studentId}
        mode={paymentSheetMode}
        open={paymentSheetOpen}
        onOpenChange={setPaymentSheetOpen}
        receiptDownload={{
          downloadingId: receiptDownload.downloadingId,
          download: (id) => void receiptDownload.download(id),
        }}
        invoiceFilter={receiptFilter}
        onClearInvoiceFilter={() => setReceiptFilter(null)}
      />
      <FeeDetailsSheet
        invoices={rows}
        invoiceId={detailsInvoiceId}
        onInvoiceChange={setDetailsInvoiceId}
        today={today}
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
      />
      <SimulatedPaymentSuccessDialog
        open={!!simResult}
        onOpenChange={(open) => !open && setSimResult(null)}
        amountPaise={simResult?.amount_paise ?? 0}
        paymentNumber={simResult?.payment_number ?? ""}
      />
    </div>
  );
}
