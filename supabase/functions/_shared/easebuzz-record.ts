// The one place where Easebuzz results reach our database. Used by easebuzz-webhook, easebuzz-reconcile
// and easebuzz-create-order (payments), and by easebuzz-webhook, easebuzz-reconcile and easebuzz-refund
// (Easebuzz's refund id).
//
// Payments are recorded only by public.fn_record_gateway_payment, which is idempotent on the Easebuzz
// transaction id: whichever caller comes first records, every other one gets DUPLICATE. The receipt
// (stored file + email / WhatsApp copies) goes out only for the caller that recorded the payment, in the
// background, so it can neither delay nor fail the answer.
//
// Secrets: INTERNAL_FUNCTION_SECRET (receipt copies go through send-notification).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import {
  checkEntryHash,
  type EasebuzzConfig,
  paymentModeFromEasebuzz,
  retrieveTransaction,
  rupeesToPaise,
  transactionState,
} from "./easebuzz.ts";
import { generateReceipt } from "./receipt.ts";

/** Fields never stored (masked card data is still card data). */
const DROP_FIELDS = new Set(["hash", "cardnum", "card_number", "name_on_card", "card_token"]);

export function sanitizePayload(p: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (!DROP_FIELDS.has(k.toLowerCase())) out[k] = v;
  return out;
}

/** Easebuzz's own transaction id. */
export function paymentRefOf(p: Record<string, string>): string {
  return (p.easepayid || p.easebuzz_id || "").trim();
}

/** Keeps the worker alive for `work` after the response is sent. Never throws. */
export function runInBackground(work: Promise<unknown>, logTag: string): void {
  const safe = work.catch((e: unknown) =>
    console.error(`[${logTag}] background work failed`, e instanceof Error ? e.message : e),
  );
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  runtime?.waitUntil?.(safe);
}

export type RecordResult =
  | {
      ok: true;
      outcome: "RECORDED" | "DUPLICATE";
      paymentId: string;
      /** Reason the payment was flagged for staff, or null. */
      review: string | null;
    }
  | { ok: true; outcome: "ORDER_NOT_FOUND" }
  | { ok: false; error: string };

/**
 * Records one captured Easebuzz payment. `fields` must already be proven to come from Easebuzz (reverse
 * hash, or our own signed status request) and to have status success.
 */
export async function recordGatewayPayment(
  admin: SupabaseClient,
  fields: Record<string, string>,
  via: "easebuzz-webhook" | "easebuzz-reconcile" | "easebuzz-create-order",
): Promise<RecordResult> {
  const paymentRef = paymentRefOf(fields);
  // `amount` is what our order asked for. net_amount_debit can include the payer's gateway charges.
  const amountPaise = rupeesToPaise(fields.amount);
  if (!paymentRef) return { ok: false, error: "easepayid missing" };
  if (amountPaise === null || amountPaise <= 0) return { ok: false, error: "amount invalid" };

  const { data, error } = await admin.rpc("fn_record_gateway_payment", {
    p_provider: "easebuzz",
    p_order_ref: fields.txnid,
    p_payment_ref: paymentRef,
    p_amount_paise: amountPaise,
    p_mode: paymentModeFromEasebuzz(fields.mode),
    p_payload: { ...sanitizePayload(fields), recorded_via: via },
  });
  if (error) return { ok: false, error: `fn_record_gateway_payment: ${error.message}` };

  const out = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  if (out.outcome === "ORDER_NOT_FOUND") {
    console.warn(`[${via}] captured payment for unknown txnid`, fields.txnid);
    return { ok: true, outcome: "ORDER_NOT_FOUND" };
  }
  if (
    (out.outcome !== "RECORDED" && out.outcome !== "DUPLICATE") ||
    typeof out.payment_id !== "string"
  ) {
    return { ok: false, error: "fn_record_gateway_payment: unexpected answer" };
  }
  const paymentId = out.payment_id;
  const review =
    out.needs_reconciliation === true
      ? typeof out.reason === "string"
        ? out.reason
        : "flagged"
      : null;
  if (review) console.warn(`[${via}] payment flagged for reconciliation`, paymentRef, review);

  if (out.outcome === "RECORDED") {
    runInBackground(
      generateReceipt(admin, paymentId, via).then((r) => {
        if (!r.ok) console.error(`[${via}] receipt failed`, paymentId, r.error);
      }),
      via,
    );
  }
  return { ok: true, outcome: out.outcome, paymentId, review };
}

export interface OrderRef {
  id: string;
  /** Our txnid. */
  provider_order_ref: string;
}

export type OrderCheck =
  /** Our payments row exists (recorded now or before). */
  | { state: "paid"; paymentId: string; recorded: boolean }
  /** The gateway knows the order and it is not paid. `state` as in transactionState(). */
  | { state: "failed" | "open" | "initiated" | "pending"; gatewayStatus: string }
  | { state: "not_found" }
  /** The gateway says paid, but it could not be verified or recorded. Logged and kept for staff. */
  | { state: "unrecorded" }
  | { state: "unavailable" };

/**
 * Asks Easebuzz about one of OUR orders and records the payment when it was captured. The caller has
 * already made sure that the order belongs to cfg.env (see orderIsForEnv).
 */
export async function checkOrderAtGateway(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  order: OrderRef,
  via: "easebuzz-reconcile" | "easebuzz-create-order",
  timeoutMs?: number,
): Promise<OrderCheck> {
  const txnid = order.provider_order_ref;
  const found = await retrieveTransaction(cfg, txnid, timeoutMs);
  if (found.kind === "not_found") return { state: "not_found" };
  if (found.kind === "unavailable") {
    console.warn(`[${via}] status lookup failed`, txnid, found.message);
    return { state: "unavailable" };
  }

  const gatewayStatus = found.fields.status ?? "";
  const state = transactionState(gatewayStatus);
  if (state !== "success") return { state, gatewayStatus };

  if ((await checkEntryHash(found.fields, cfg.salt)) === "mismatch") {
    console.error(`[${via}] status API hash mismatch, payment NOT recorded`, txnid);
    await noteOrderCheck(admin, order.id, "success_unverified", false, via);
    return { state: "unrecorded" };
  }
  const recorded = await recordGatewayPayment(admin, found.fields, via);
  if (!recorded.ok || recorded.outcome === "ORDER_NOT_FOUND") {
    console.error(
      `[${via}] captured payment could not be recorded`,
      txnid,
      recorded.ok ? recorded.outcome : recorded.error,
    );
    await noteOrderCheck(admin, order.id, "success_not_recorded", false, via);
    return { state: "unrecorded" };
  }
  return {
    state: "paid",
    paymentId: recorded.paymentId,
    recorded: recorded.outcome === "RECORDED",
  };
}

/** Stores the gateway's answer on the order and plans the next check. Best effort. */
export async function noteOrderCheck(
  admin: SupabaseClient,
  orderId: string,
  gatewayStatus: string,
  notPaid: boolean,
  logTag: string,
): Promise<void> {
  const { error } = await admin.rpc("fn_note_payment_order_check", {
    p_order_id: orderId,
    p_gateway_status: gatewayStatus,
    p_not_paid: notPaid,
  });
  if (error) console.warn(`[${logTag}] could not note the order check`, orderId, error.message);
}

/**
 * easebuzz-create-order writes the environment into the idempotency key
 * (`inv:<invoice>:balance:<paise>:<env>:<txnid>`). A test order must never be looked up with live keys.
 */
export function orderIsForEnv(idempotencyKey: string | null, env: EasebuzzConfig["env"]): boolean {
  return (idempotencyKey ?? "").includes(`:${env}:`);
}

/**
 * Stores Easebuzz's own refund id next to our merchant_refund_id. Best effort: the status API normally
 * echoes our id, this is the second way to find the refund. Does nothing before migration 20261226090000.
 */
export async function saveGatewayRefundId(
  admin: SupabaseClient,
  refund: { id: string; gateway_refund_id?: string | null },
  gatewayRefundId: string | null,
  logTag: string,
): Promise<void> {
  if (!gatewayRefundId || gatewayRefundId === refund.gateway_refund_id) return;
  const { error } = await admin
    .from("refunds")
    .update({ gateway_refund_id: gatewayRefundId })
    .eq("id", refund.id);
  if (error) console.warn(`[${logTag}] gateway refund id not saved`, refund.id, error.message);
}
