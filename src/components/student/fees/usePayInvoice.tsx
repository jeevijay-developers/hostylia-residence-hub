import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { SimulatedPaymentSuccessDialog } from "@/components/finance/SimulatedPaymentSuccessDialog";
import type { EasebuzzResult } from "@/lib/easebuzz-result";
import { createPaymentOrder } from "@/lib/finance.functions";
import type { PayErrorCode } from "@/schemas/finance";
import { loadEasebuzzCheckout, openEasebuzzCheckout, type CheckoutOutcome } from "./easebuzz";
import type { StudentInvoiceRow } from "./fee-status";
import { PaymentConfirmDialog } from "./PaymentConfirmDialog";
import {
  dismissCheckout,
  hasUnansweredCheckout,
  readInterruptedCheckout,
  readOpenCheckout,
  rememberCheckout,
  resolveCheckout,
  type PendingCheckout,
} from "./pending-checkout";
import { ReviewPaymentDialog } from "./ReviewPaymentDialog";
import type { AwaitedCheckout } from "./usePaymentConfirmation";

/** Who is paying: the student for themself, or a linked guardian for the child. */
export type FeesPayer = "student" | "guardian";

/** Lets the review dialog release its focus trap and scroll lock before Easebuzz's window opens. */
const DIALOG_RELEASE_MS = 100;
/** Pay stays locked this long while the browser is on its way to the hosted page. */
const REDIRECT_LOCK_MS = 10_000;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function payErrorKey(code: PayErrorCode, payer: FeesPayer): string {
  if (payer === "guardian") {
    // A turned-off link, or `can_pay_fees` off: "not available for this child yet".
    if (code === "forbidden" || code === "kyc") return "parent.payments.pay.errors.guardian";
    // A parent cannot edit their own mobile number, so the office has to.
    if (code === "phone") return "parent.payments.pay.errors.phoneGuardian";
  }
  return `parent.payments.pay.errors.${code}`;
}

function awaited(entry: PendingCheckout, endedAt: number, isUnsure: boolean): AwaitedCheckout {
  const { paymentOrderId, invoiceId, studentId, amountPaise } = entry;
  return { paymentOrderId, invoiceId, studentId, amountPaise, endedAt, isUnsure };
}

/**
 * Paying one invoice, end to end; the student Fees and parent Payments screens share it (same flow as
 * the mobile app's usePayInvoice):
 * 1. `pay(invoice)` opens "Review payment"; Continue creates the order and opens Easebuzz checkout over
 *    the page. If its script cannot load, the browser goes to Easebuzz's hosted page, which comes back
 *    through /api/easebuzz/return with `?payment=<result>` (`returned`).
 * 2. Paid or pending → the confirmation dialog waits for the server's payment row (never marks paid
 *    itself). Ended without a result → the same dialog, neutral. Cancelled / failed → toast, and the
 *    fees are read again now and twice more (a UPI app may still complete it).
 * 3. Simulation mode → the "SIMULATED" dialog.
 * A checkout cut short by a reload is checked once when the screen opens again. The client never
 * records money. Texts live under `parent.payments` in en.json for both screens.
 */
export function usePayInvoice({
  studentId,
  payer,
  returned,
  onReturnHandled,
}: {
  studentId: string;
  payer: FeesPayer;
  /** `?payment=` after the hosted page. */
  returned?: EasebuzzResult;
  /** Strip `?payment=` from the URL. */
  onReturnHandled: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const createOrder = useServerFn(createPaymentOrder);
  const [review, setReview] = useState<StudentInvoiceRow | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<AwaitedCheckout | null>(null);
  const [simulated, setSimulated] = useState<{
    amount_paise: number;
    payment_number: string;
  } | null>(null);
  // Synchronous lock: `payingId` is stale until the next render, so two clicks in one frame would
  // otherwise create two orders.
  const payingRef = useRef(false);
  const isMountedRef = useRef(true);
  const hasRestoredRef = useRef(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      timers.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const refreshFees = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["student-invoices"] });
    void qc.invalidateQueries({ queryKey: ["student-payments"] });
    void qc.invalidateQueries({ queryKey: ["student-invoice-detail"] });
  }, [qc]);

  /** Plain RLS reads, now and twice more while a late webhook may land. */
  const refreshSoon = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    refreshFees();
    timers.current = [4_000, 12_000].map((ms) => window.setTimeout(refreshFees, ms));
  }, [refreshFees]);

  /** Easebuzz itself said cancelled or failed. A UPI app may still complete it, so nothing is promised. */
  const showNotPaid = useCallback(
    (result: "cancelled" | "failed") => {
      refreshSoon();
      if (result === "cancelled") {
        toast(t("parent.payments.pay.cancelled"), {
          description: t("parent.payments.pay.cancelledBody"),
        });
      } else {
        toast.error(t("parent.payments.pay.failed"), {
          description: t("parent.payments.pay.failureHint"),
        });
      }
    },
    [refreshSoon, t],
  );

  // Back from the hosted page, or the page was reloaded during checkout. Once per mount.
  useEffect(() => {
    if (hasRestoredRef.current) return;
    hasRestoredRef.current = true;
    if (!returned) {
      const left = readInterruptedCheckout(studentId);
      if (left) setConfirm(awaited(left, left.startedAt, true));
      return;
    }
    onReturnHandled();
    const entry = readOpenCheckout(studentId);
    if (returned === "cancelled" || returned === "failed") {
      if (entry) resolveCheckout(entry.paymentOrderId);
      showNotPaid(returned);
    } else if (entry) {
      setConfirm(awaited(entry, Date.now(), false));
    } else {
      // Which order it was is unknown here (another tab, blocked storage), so nothing can be awaited.
      refreshSoon();
      toast(t("parent.payments.pay.returned"), {
        description: t("parent.payments.pay.returnedBody"),
      });
    }
  }, [onReturnHandled, refreshSoon, returned, showNotPaid, studentId, t]);

  // Browser Back from the hosted page can bring this very page back from memory, without a remount.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      const entry = e.persisted ? readOpenCheckout(studentId) : null;
      if (!entry) return;
      setReview(null);
      setConfirm(awaited(entry, Date.now(), true));
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [studentId]);

  const onOutcome = (entry: PendingCheckout, outcome: CheckoutOutcome) => {
    if (outcome === "submitted" || outcome === "closed") {
      // Again, because an earlier "failed" in the same window dropped it. If the payer left for
      // another screen, the next page load checks it.
      rememberCheckout(entry);
      if (isMountedRef.current) setConfirm(awaited(entry, Date.now(), outcome === "closed"));
      return;
    }
    resolveCheckout(entry.paymentOrderId);
    if (outcome === "notOpened") {
      toast.error(t("parent.payments.pay.notStarted"), {
        description: t("parent.payments.pay.errors.unavailable"),
      });
      return;
    }
    showNotPaid(outcome);
  };

  const showRefusal = (code: PayErrorCode) => {
    if (code === "kyc") void qc.invalidateQueries({ queryKey: ["kyc-complete", studentId] });
    if (code === "paid" || code === "notFound" || code === "notPayable" || code === "confirming") {
      refreshFees();
    }
    toast.error(t("parent.payments.pay.notStarted"), { description: t(payErrorKey(code, payer)) });
  };

  const start = async (invoice: StudentInvoiceRow) => {
    if (payingRef.current) return;
    payingRef.current = true;
    setPayingId(invoice.id);
    try {
      const out = await createOrder({ data: { invoice_id: invoice.id } });
      if (!isMountedRef.current) return;
      if ("error" in out) {
        showRefusal(out.error.code);
        return;
      }
      if ("simulated" in out) {
        refreshFees();
        setSimulated(out);
        return;
      }
      const isLoaded = await loadEasebuzzCheckout();
      if (!isMountedRef.current) return;
      const entry: PendingCheckout = {
        paymentOrderId: out.payment_order_id,
        invoiceId: invoice.id,
        studentId,
        amountPaise: out.amount_paise,
        startedAt: Date.now(),
        isDismissed: false,
      };
      if (isLoaded) {
        setReview(null);
        await wait(DIALOG_RELEASE_MS);
        if (!isMountedRef.current) return;
        rememberCheckout(entry);
        if (openEasebuzzCheckout(out, (outcome) => onOutcome(entry, outcome))) return;
      }
      rememberCheckout(entry);
      window.location.assign(out.pay_url);
      await wait(REDIRECT_LOCK_MS);
    } catch {
      // The request itself failed (offline, signed out): there is no server code to explain it.
      toast.error(t("parent.payments.pay.notStarted"), {
        description: t("parent.payments.pay.failureHint"),
      });
    } finally {
      payingRef.current = false;
      setPayingId(null);
      setReview(null);
    }
  };

  /** Opens "Review payment"; its Continue creates the order. */
  const pay = (invoice: StudentInvoiceRow) => {
    if (payingRef.current || confirm) return;
    // Head start for the checkout script; Continue waits for it (or gives up on it) either way.
    void loadEasebuzzCheckout();
    setReview(invoice);
  };

  const element = (
    <>
      {review ? (
        <ReviewPaymentDialog
          invoice={review}
          isStarting={payingId === review.id}
          hasUnansweredCheckout={hasUnansweredCheckout(review.id)}
          onContinue={() => void start(review)}
          onClose={() => setReview(null)}
        />
      ) : null}
      {confirm ? (
        <PaymentConfirmDialog
          key={confirm.paymentOrderId}
          checkout={confirm}
          onClose={() => {
            dismissCheckout(confirm.paymentOrderId);
            setConfirm(null);
            // The payment may be recorded just after the check was closed.
            refreshSoon();
          }}
        />
      ) : null}
      <SimulatedPaymentSuccessDialog
        open={!!simulated}
        onOpenChange={(open) => !open && setSimulated(null)}
        amountPaise={simulated?.amount_paise ?? 0}
        paymentNumber={simulated?.payment_number ?? ""}
      />
    </>
  );

  return { pay, payingId, isBusy: payingId !== null || confirm !== null, element };
}
