import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { reconcilePaymentOrder } from "@/lib/finance.functions";
import type { ReconcileState } from "@/schemas/finance";
import { RECEIVED_PAYMENT_STATUSES } from "./fee-status";
import { resolveCheckout } from "./pending-checkout";

/** Poll delays after checkout: quick at first, then backing off (ms). */
const CONFIRM_DELAYS = [2_000, 3_000, 4_000, 5_000, 8_000, 10_000, 15_000] as const;
/** After this long without a payment row, show "still confirming" (the poll stops). */
const CONFIRM_TIMEOUT_MS = 90_000;
/** The gateway is asked this long after checkout ended, so the webhook usually answers first. */
const RECONCILE_FIRST_MS = 4_000;
/** Then at most this often while waiting (server limit: 40 per 10 minutes). */
const RECONCILE_EVERY_MS = 15_000;

/** The checkout whose payment row is awaited. */
export interface AwaitedCheckout {
  paymentOrderId: string;
  invoiceId: string;
  studentId: string;
  amountPaise: number;
  /** When checkout ended (epoch ms). */
  endedAt: number;
  /**
   * Checkout ended without a result, so most likely nothing was paid: the first answer from the gateway
   * ends the spinner instead of the full wait.
   */
  isUnsure: boolean;
}

export interface ConfirmedPayment {
  id: string;
  payment_number: string;
  amount_paise: number;
}

export type ConfirmationState =
  | { kind: "confirming" }
  | { kind: "confirmed"; payment: ConfirmedPayment }
  /** The gateway says this checkout was not paid. A late payment row still wins. */
  | { kind: "failed" }
  /** No payment yet; the check goes on quietly until CONFIRM_TIMEOUT_MS. */
  | { kind: "timeout" };

/** One wait: a new one starts per "Check again". */
interface Wait {
  startedAt: number;
  isRecheck: boolean;
  outcome: "waiting" | "undecided" | "failed";
}

const newWait = (isRecheck: boolean): Wait => ({
  startedAt: Date.now(),
  isRecheck,
  outcome: "waiting",
});

/** Null on any error (rate limit, offline, function not deployed): no information, keep waiting. */
async function askGateway(paymentOrderId: string): Promise<ReconcileState | null> {
  try {
    const { state } = await reconcilePaymentOrder({ data: { payment_order_id: paymentOrderId } });
    return state;
  } catch {
    return null;
  }
}

let channelCount = 0;

/**
 * Waits for the server to record the payment for one order (port of the mobile app's hook). The checkout
 * result is NEVER proof of payment: this only reports "confirmed" once a `payments` row with that
 * `payment_order_id` and a received status is readable under RLS. Polls with backoff, re-checks at once
 * when the invoice row changes (invoices are in the realtime publication; payments are not), and asks
 * easebuzz-reconcile to look the checkout up at the gateway: "paid" only triggers a re-read, "failed"
 * ends the wait. After CONFIRM_TIMEOUT_MS it reports `timeout`; `checkAgain()` asks again at once.
 *
 * One order per mount: give the component that uses it `key={paymentOrderId}`.
 */
export function usePaymentConfirmation({
  paymentOrderId,
  invoiceId,
  studentId,
  endedAt,
  isUnsure,
}: AwaitedCheckout) {
  const qc = useQueryClient();
  const [wait, setWait] = useState<Wait>(() => newWait(false));
  const { startedAt, isRecheck } = wait;
  const endsOnFirstAnswer = isRecheck || isUnsure;

  useEffect(() => {
    const timer = window.setTimeout(
      () =>
        setWait((w) =>
          w.startedAt === startedAt && w.outcome === "waiting" ? { ...w, outcome: "undecided" } : w,
        ),
      Math.max(0, startedAt + CONFIRM_TIMEOUT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [startedAt]);

  const q = useQuery({
    queryKey: ["payment-confirmation", studentId, paymentOrderId],
    gcTime: 0,
    staleTime: 0,
    queryFn: async (): Promise<ConfirmedPayment | null> => {
      const { data, error } = await supabase
        .from("payments")
        .select("id, payment_number, amount_paise")
        .eq("payment_order_id", paymentOrderId)
        .eq("student_id", studentId)
        .in("status", RECEIVED_PAYMENT_STATUSES)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
    refetchInterval: (query) => {
      if (query.state.data) return false;
      if (Date.now() - startedAt >= CONFIRM_TIMEOUT_MS) return false;
      const n = query.state.dataUpdateCount + query.state.errorUpdateCount;
      return CONFIRM_DELAYS[Math.min(n, CONFIRM_DELAYS.length - 1)];
    },
  });

  const { refetch } = q;
  const confirmed = q.data ?? null;
  const isConfirmed = confirmed !== null;

  // Ask the gateway: after a short head start for the webhook, then every RECONCILE_EVERY_MS until the
  // row is there, the gateway says no, or time is up.
  useEffect(() => {
    if (isConfirmed) return;
    let isCancelled = false;
    let timer = 0;
    const settle = (outcome: Wait["outcome"]) =>
      setWait((w) => (w.startedAt === startedAt ? { ...w, outcome } : w));
    const ask = async () => {
      const answer = await askGateway(paymentOrderId);
      if (isCancelled) return;
      void refetch();
      if (answer === "failed") {
        resolveCheckout(paymentOrderId);
        settle("failed");
        return;
      }
      if (endsOnFirstAnswer && answer !== "paid") settle("undecided");
      if (Date.now() + RECONCILE_EVERY_MS < startedAt + CONFIRM_TIMEOUT_MS) {
        timer = window.setTimeout(() => void ask(), RECONCILE_EVERY_MS);
      }
    };
    const delay = isRecheck ? 0 : Math.max(0, endedAt + RECONCILE_FIRST_MS - Date.now());
    timer = window.setTimeout(() => void ask(), delay);
    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [endedAt, endsOnFirstAnswer, isConfirmed, isRecheck, paymentOrderId, refetch, startedAt]);

  // Recording a payment also recalculates the invoice: re-check at once when it changes.
  useEffect(() => {
    if (isConfirmed) return;
    // A new topic every time: supabase.channel() hands back an already joined channel for a known one.
    channelCount += 1;
    const channel = supabase
      .channel(`fees-confirm-${paymentOrderId}-${channelCount}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "invoices", filter: `id=eq.${invoiceId}` },
        () => void refetch(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [invoiceId, isConfirmed, paymentOrderId, refetch]);

  useEffect(() => {
    if (!isConfirmed) return;
    resolveCheckout(paymentOrderId);
    void qc.invalidateQueries({ queryKey: ["student-invoices"] });
    void qc.invalidateQueries({ queryKey: ["student-payments"] });
    void qc.invalidateQueries({ queryKey: ["student-invoice-detail", invoiceId] });
  }, [invoiceId, isConfirmed, paymentOrderId, qc]);

  let state: ConfirmationState;
  if (confirmed) state = { kind: "confirmed", payment: confirmed };
  else if (wait.outcome === "failed") state = { kind: "failed" };
  else if (wait.outcome === "undecided") state = { kind: "timeout" };
  else state = { kind: "confirming" };

  return {
    state,
    checkAgain: () => {
      setWait(newWait(true));
      void refetch();
    },
  };
}
