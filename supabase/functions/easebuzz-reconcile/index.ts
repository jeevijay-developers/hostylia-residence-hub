// Asks Easebuzz about payments (and refunds) that our webhook may have missed, and records the result.
// verify_jwt = false in config.toml: both modes authenticate here.
//
// User mode: the payer's app after the checkout closed, and "Check again".
//   POST { payment_order_id } with the user's JWT
//   -> 200 { state: "paid" | "pending" | "failed", payment_id? }
//        paid     our payments row exists now
//        failed   Easebuzz reports a definite failure or cancellation
//        pending  anything else, including "Easebuzz cannot be reached"
//   -> { error } with 400 / 401 / 403 (not the user's own order) / 404 / 405 / 429 / 503
//   The answer is a hint. The payments row the user can read under RLS stays the proof.
//
// Batch mode: pg_cron, fn_invoke_easebuzz_reconcile every 5 minutes when something is due.
//   POST {} with x-hostylia-internal
//   -> 200 { ok: true, orders: {...}, refunds: {...} } (counters), 401, 503
//   Orders: PENDING and CANCELLED ones of the CURRENT environment, claimed with a lease and a back-off that
//   grows with their age (fn_claim_easebuzz_orders / fn_note_payment_order_check). An order is retired only by
//   a definite "not paid" answer 72 hours or more after it was created.
//   Refunds: PROCESSING ones that have a gateway reference, hourly, then every 6 hours.
//
// A payment is recorded only when Easebuzz's status API returns our txnid and our merchant key with status
// "success" and a hash that is absent or correct (_shared/easebuzz-record.ts). Recording is idempotent.
//
// Secrets: the Easebuzz ones (_shared/easebuzz.ts), INTERNAL_FUNCTION_SECRET.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import { easebuzzConfig, type EasebuzzConfig, missingConfigMessage } from "../_shared/easebuzz.ts";
import {
  checkOrderAtGateway,
  noteOrderCheck,
  orderIsForEnv,
  type OrderRef,
  saveGatewayRefundId,
} from "../_shared/easebuzz-record.ts";
import { fetchGatewayRefund, mapGatewayStatus } from "../_shared/easebuzz-refund.ts";
import {
  adminClient,
  checkRateLimit,
  type Cors,
  GENERIC_ERROR,
  getCaller,
  isInternalCaller,
  json,
  readJsonBody,
  SIGN_IN_AGAIN,
} from "../_shared/http.ts";

const LOG = "easebuzz-reconcile";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const USER_LIMIT = 40;
const USER_WINDOW_SECONDS = 600;
const USER_TIMEOUT_MS = 8_000;

const BATCH_ORDERS = 40;
const BATCH_REFUNDS = 20;
const BATCH_CONCURRENCY = 3;
const BATCH_TIMEOUT_MS = 10_000;
/** No new gateway call starts after this; the function's wall-clock limit is 150 s. */
const BATCH_BUDGET_MS = 60_000;
/** This many failed lookups in a row = Easebuzz is down; the rest waits for its next turn. */
const MAX_FAILURES_IN_A_ROW = 5;

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors);
  try {
    if (req.headers.has("x-hostylia-internal")) {
      if (!isInternalCaller(req)) return json({ error: "Unauthorized" }, 401, cors);
      return await runBatch(cors);
    }
    return await checkOwnOrder(req, cors);
  } catch (e) {
    console.error(`[${LOG}] unhandled`, e instanceof Error ? e.message : e);
    return json({ error: GENERIC_ERROR }, 503, cors);
  }
});

// --- User mode ---------------------------------------------------------------

async function checkOwnOrder(req: Request, cors: Cors): Promise<Response> {
  const caller = await getCaller(req);
  if (!caller) return json({ error: SIGN_IN_AGAIN }, 401, cors);

  const body = await readJsonBody(req);
  const orderId =
    typeof body === "object" && body !== null && "payment_order_id" in body
      ? body.payment_order_id
      : null;
  if (typeof orderId !== "string" || !UUID_RE.test(orderId)) {
    return json({ error: "payment_order_id required" }, 400, cors);
  }

  const admin = adminClient();
  const rate = await checkRateLimit(
    admin,
    `easebuzz-reconcile:${caller.user.id}`,
    USER_LIMIT,
    USER_WINDOW_SECONDS,
  );
  if (rate === "limited") {
    return json({ error: "Too many checks. Please wait a few minutes." }, 429, cors);
  }
  if (rate === "error") return json({ error: GENERIC_ERROR }, 503, cors);

  const { data: order, error } = await admin
    .from("payment_orders")
    .select("id, created_by_user_id, provider, provider_order_ref, status, idempotency_key")
    .eq("id", orderId)
    .maybeSingle();
  if (error) {
    console.error(`[${LOG}] order lookup failed`, error.code, error.message);
    return json({ error: GENERIC_ERROR }, 503, cors);
  }
  if (!order) return json({ error: "Payment not found" }, 404, cors);
  if (order.created_by_user_id !== caller.user.id) return json({ error: "Forbidden" }, 403, cors);

  const { data: paid, error: paidErr } = await admin
    .from("payments")
    .select("id")
    .eq("payment_order_id", order.id)
    .limit(1)
    .maybeSingle();
  if (paidErr) {
    console.error(`[${LOG}] payment lookup failed`, paidErr.code, paidErr.message);
    return json({ error: GENERIC_ERROR }, 503, cors);
  }
  if (paid) return json({ state: "paid", payment_id: paid.id }, 200, cors);

  const cfg = easebuzzConfig();
  if (!cfg) {
    console.error(`[${LOG}]`, missingConfigMessage());
    return json({ error: "Online payment is not available right now." }, 503, cors);
  }
  if (order.provider !== "easebuzz" || !orderIsForEnv(order.idempotency_key, cfg.env)) {
    return json({ state: "pending" }, 200, cors);
  }

  const check = await checkOrderAtGateway(admin, cfg, order, LOG, USER_TIMEOUT_MS);
  if (check.state === "paid") {
    return json({ state: "paid", payment_id: check.paymentId }, 200, cors);
  }
  // Nothing is written for "failed": the payer may retry on the same page, and the batch keeps looking.
  return json({ state: check.state === "failed" ? "failed" : "pending" }, 200, cors);
}

// --- Batch mode --------------------------------------------------------------

/** Shared by both halves of a run, so that a dead gateway stops the refunds too. */
interface Run {
  deadline: number;
  failuresInARow: number;
}

function mayContinue(run: Run): boolean {
  return Date.now() < run.deadline && run.failuresInARow < MAX_FAILURES_IN_A_ROW;
}

/** Runs `work` for every item, BATCH_CONCURRENCY at a time, until the run has to stop. */
async function forEachBounded<T>(run: Run, items: T[], work: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    while (mayContinue(run)) {
      const item = queue.shift();
      if (item === undefined) return;
      try {
        await work(item);
      } catch (e) {
        console.error(`[${LOG}] item failed`, e instanceof Error ? e.message : e);
      }
    }
  };
  await Promise.all(Array.from({ length: BATCH_CONCURRENCY }, worker));
  return queue.length;
}

async function runBatch(cors: Cors): Promise<Response> {
  const cfg = easebuzzConfig();
  if (!cfg) {
    console.error(`[${LOG}]`, missingConfigMessage());
    return json({ error: "Easebuzz is not configured" }, 503, cors);
  }
  const admin = adminClient();
  const run: Run = { deadline: Date.now() + BATCH_BUDGET_MS, failuresInARow: 0 };

  const orders = await reconcileOrders(admin, cfg, run);
  const refunds = mayContinue(run) ? await syncRefunds(admin, cfg, run) : { claimed: 0 };
  if (!orders || !refunds) return json({ error: "Work list not available" }, 503, cors);

  if (run.failuresInARow >= MAX_FAILURES_IN_A_ROW) {
    console.error(`[${LOG}] Easebuzz does not answer; run stopped early`);
  }
  return json({ ok: true, orders, refunds }, 200, cors);
}

async function reconcileOrders(admin: SupabaseClient, cfg: EasebuzzConfig, run: Run) {
  const { data, error } = await admin.rpc("fn_claim_easebuzz_orders", {
    p_env: cfg.env,
    p_limit: BATCH_ORDERS,
  });
  if (error) {
    // Also when migration 20261226090000 is not applied yet.
    console.error(`[${LOG}] could not claim orders`, error.code, error.message);
    return null;
  }
  const claimed = (data ?? []) as OrderRef[];
  const count = { claimed: claimed.length, recorded: 0, not_paid: 0, waiting: 0, problems: 0 };

  const left = await forEachBounded(run, claimed, async (order) => {
    const check = await checkOrderAtGateway(admin, cfg, order, LOG, BATCH_TIMEOUT_MS);
    if (check.state === "unavailable") {
      // Not noted: the lease from the claim makes it due again in 10 minutes.
      run.failuresInARow += 1;
      count.problems += 1;
      return;
    }
    run.failuresInARow = 0;
    switch (check.state) {
      case "paid":
        if (check.recorded) {
          count.recorded += 1;
          console.warn(`[${LOG}] recorded a payment the webhook missed`, order.provider_order_ref);
        }
        return;
      case "unrecorded":
        count.problems += 1;
        return;
      case "not_found":
        count.not_paid += 1;
        return noteOrderCheck(admin, order.id, "not_found", true, LOG);
      case "failed":
      case "open":
        count.not_paid += 1;
        return noteOrderCheck(admin, order.id, check.gatewayStatus, true, LOG);
      case "initiated":
      case "pending":
        count.waiting += 1;
        // An unknown word is stored as it came, so that it shows up in the order row.
        return noteOrderCheck(admin, order.id, check.gatewayStatus || "missing", false, LOG);
    }
  });
  return { ...count, left };
}

interface RefundWork {
  id: string;
  easebuzz_id: string;
  provider_refund_ref: string;
  gateway_refund_id: string | null;
  provider_status: string | null;
}

async function syncRefunds(admin: SupabaseClient, cfg: EasebuzzConfig, run: Run) {
  const { data, error } = await admin.rpc("fn_claim_easebuzz_refunds", {
    p_env: cfg.env,
    p_limit: BATCH_REFUNDS,
  });
  if (error) {
    console.error(`[${LOG}] could not claim refunds`, error.code, error.message);
    return null;
  }
  const claimed = (data ?? []) as RefundWork[];
  const count = { claimed: claimed.length, completed: 0, failed: 0, waiting: 0, problems: 0 };

  const left = await forEachBounded(run, claimed, async (refund) => {
    const result = await fetchGatewayRefund(cfg, {
      easebuzzId: refund.easebuzz_id,
      refundId: refund.id,
      providerRef: refund.provider_refund_ref,
      gatewayRefundId: refund.gateway_refund_id,
    });
    if (!result.ok) {
      console.warn(`[${LOG}] refund lookup inconclusive`, refund.id, result.message);
      count.problems += 1;
      return;
    }
    await saveGatewayRefundId(admin, refund, result.refund.gatewayRefundId, LOG);
    const verdict = mapGatewayStatus(result.refund.status);
    // Every write to refunds adds an audit row, so "still pending" is only recorded once.
    if (verdict === "pending" && refund.provider_status === "pending") {
      count.waiting += 1;
      return;
    }
    const { error: rpcErr } = await admin.rpc("fn_record_refund_gateway_result", {
      p_refund_id: refund.id,
      p_gateway_refund_id: result.refund.id,
      p_gateway_status: verdict,
      p_amount_paise: result.refund.amountPaise,
      p_error: verdict === "failed" ? "The gateway reported the refund as failed" : null,
    });
    if (rpcErr) {
      console.error(`[${LOG}] refund verdict not recorded`, refund.id, rpcErr.message);
      count.problems += 1;
    } else if (verdict === "processed") count.completed += 1;
    else if (verdict === "failed") count.failed += 1;
    else count.waiting += 1;
  });
  return { ...count, left };
}
