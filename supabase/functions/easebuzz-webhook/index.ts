// Easebuzz webhook receiver (Transaction Webhook + Refund Webhook). verify_jwt = false in config.toml.
// Easebuzz only calls URLs on the merchant's registered domain, so it reaches this function through the
// web app's forwarder (src/routes/api/easebuzz/webhook.ts), which passes the raw body through untouched.
// Idempotent via public.webhook_events(provider, event_id).
//
// Transaction webhook: form POST with the same fields as the payment response. Authentic only when the
// reverse hash (salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key) matches AND `key`
// is our merchant key (Easebuzz WooCommerce plugin, update_webhook.php). status 'success' records the
// payment through public.fn_record_gateway_payment (one transaction: record, flag, activate); the receipt
// goes out in the background, only for the call that recorded it (_shared/easebuzz-record.ts).
//
// Refund webhook: its payload format is not publicly documented and it is unsigned, so its body is never
// trusted. It only tells us WHICH refund (or, for a refund made in the Easebuzz dashboard, which payment) to
// re-read; the verdict comes from Easebuzz's refund status API (server-to-server, hash-signed request) and is
// recorded by fn_record_refund_gateway_result / fn_flag_external_refund. Nothing is stored for a
// notification that names nothing of ours, and re-reads are rate limited per refund / payment.
//
// Money rule: an event is only marked PROCESSED after the payment is durably recorded. Any database
// failure marks the event FAILED and answers 500 so Easebuzz retries; recording is idempotent on
// uniq_payments_provider_ref (provider, provider_payment_ref). A payment whose webhook never arrives is picked
// up by easebuzz-reconcile.
//
// Secrets: the Easebuzz ones (_shared/easebuzz.ts) and INTERNAL_FUNCTION_SECRET (receipt copies).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import {
  easebuzzConfig,
  type EasebuzzConfig,
  parseGatewayBody,
  verifyReverseHash,
} from "../_shared/easebuzz.ts";
import {
  paymentRefOf,
  recordGatewayPayment,
  sanitizePayload,
  saveGatewayRefundId,
} from "../_shared/easebuzz-record.ts";
import {
  fetchGatewayRefund,
  isNothingToList,
  listGatewayRefunds,
  mapGatewayStatus,
  merchantRefundId,
  merchantRefundPrefix,
} from "../_shared/easebuzz-refund.ts";
import { checkRateLimit } from "../_shared/http.ts";

/** A real notification is a few KB. */
const MAX_BODY_BYTES = 32 * 1024;
/** Refund re-reads per refund / payment. */
const REFUND_LIMIT = 30;
const REFUND_WINDOW_SECONDS = 600;

/** Caller-supplied text for a log line: printable, short. */
function forLog(v: string | undefined): string {
  return (v ?? "").replace(/[^\w.:-]/g, "?").slice(0, 64);
}

function isRefundNotification(p: Record<string, string>): boolean {
  // A transaction payload carries productinfo; a refund notification carries refund fields.
  return !!(
    p.merchant_refund_id ||
    p.refund_status ||
    (p.refund_id && p.productinfo === undefined)
  );
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const cfg = easebuzzConfig();
  const url = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!cfg || !url || !serviceKey) return new Response("Webhook not configured", { status: 503 });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    return new Response("Payload too large", { status: 413 });
  }
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return new Response("Payload too large", { status: 413 });
  let p = parseGatewayBody(raw, req.headers.get("content-type"));
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (isRefundNotification(p)) return handleRefundNudge(admin, cfg, p);

  if (!p.txnid || !p.hash) return new Response("Invalid payload", { status: 400 });
  let authentic = p.key === cfg.key && (await verifyReverseHash(p, cfg.salt));
  if (!authentic && raw.includes("%25")) {
    // The WooCommerce plugin url-decodes the body once more before parsing; accept that encoding too.
    const alt = parseGatewayBody(decodeOnce(raw), "application/x-www-form-urlencoded");
    if (alt.key === cfg.key && (await verifyReverseHash(alt, cfg.salt))) {
      p = alt;
      authentic = true;
    }
  }
  if (!authentic) {
    // A stream of these for real txnids means a wrong salt / environment: payments then only arrive through
    // easebuzz-reconcile (fn_payment_capture_health: PAYMENT_WITHOUT_WEBHOOK).
    console.error(
      "[easebuzz-webhook] signature check failed; txnid",
      forLog(p.txnid),
      p.key === cfg.key ? "(key is ours)" : "(key is NOT ours)",
    );
    return new Response("Invalid signature", { status: 401 });
  }

  const status = (p.status ?? "").trim().toLowerCase();
  const paymentRef = paymentRefOf(p);
  const eventType = `transaction.${status || "unknown"}`;
  const eventId = `${paymentRef || p.txnid}:${eventType}`;

  const begin = await beginEvent(admin, eventId, eventType, sanitizePayload(p));
  if (begin === "error") return new Response("error", { status: 500 });
  if (begin === "done") return new Response("ok", { status: 200 });

  let finalStatus: "PROCESSED" | "SKIPPED" = status === "success" ? "PROCESSED" : "SKIPPED";
  let finalNote: string | null =
    status === "success" ? null : `status ${status || "missing"} not recorded`;
  try {
    if (status === "success") {
      const recorded = await recordGatewayPayment(admin, p, "easebuzz-webhook");
      if (!recorded.ok) throw new Error(recorded.error);
      if (recorded.outcome === "ORDER_NOT_FOUND") {
        // Not one of our txnids (another integration on the account / other environment).
        finalStatus = "SKIPPED";
        finalNote = "payment order not found";
      } else if (recorded.review) {
        finalNote = `needs reconciliation: ${recorded.review}`;
      }
    }
  } catch (e) {
    return failEvent(admin, eventId, eventType, e);
  }
  return finishEvent(admin, eventId, finalStatus, finalNote);
});

/** One more url-decode; the text itself when it is not valid encoding. */
function decodeOnce(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** A gateway id from an unsigned body: only used in lookups when it looks like one. */
function idParam(v: string | undefined): string | null {
  const s = (v ?? "").trim();
  return /^[A-Za-z0-9_-]{4,64}$/.test(s) ? s : null;
}

interface RefundRow {
  id: string;
  payment_id: string;
  status: string;
  provider_refund_ref: string | null;
  attempt_count: number;
  /** Absent before migration 20261226090000. */
  gateway_refund_id?: string | null;
}

interface PaymentRow {
  id: string;
  provider: string | null;
  provider_payment_ref: string | null;
}

/** Our refund named by the notification, or null. Throws on a database error. */
async function findRefund(
  admin: SupabaseClient,
  merchant: string | null,
  gatewayId: string | null,
): Promise<RefundRow | null> {
  // Our merchant_refund_id is "<refund uuid hex>A<attempt>": recover the uuid from it.
  const hex = /^([0-9A-F]{32})A\d+$/.exec(merchant ?? "")?.[1];
  if (hex) {
    const uuid =
      `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase();
    const { data, error } = await admin.from("refunds").select("*").eq("id", uuid).maybeSingle();
    if (error) throw new Error(`refund lookup: ${error.message}`);
    return data;
  }
  if (!gatewayId) return null;
  for (const column of ["provider_refund_ref", "gateway_refund_id"]) {
    const { data, error } = await admin
      .from("refunds")
      .select("*")
      .eq("provider", "easebuzz")
      .eq(column, gatewayId)
      .limit(1)
      .maybeSingle();
    // 42703: gateway_refund_id does not exist yet (migration 20261226090000 not applied).
    if (error && error.code !== "42703") throw new Error(`refund lookup: ${error.message}`);
    if (data) return data;
  }
  return null;
}

/** The Easebuzz payment named by the notification (transaction id or txnid), or null. */
async function findPayment(
  admin: SupabaseClient,
  p: Record<string, string>,
): Promise<PaymentRow | null> {
  const lookups = [
    ["provider_payment_ref", idParam(p.easebuzz_id)],
    ["provider_payment_ref", idParam(p.easepayid)],
    ["provider_order_ref", idParam(p.txnid)],
  ] as const;
  for (const [column, value] of lookups) {
    if (!value) continue;
    const { data, error } = await admin
      .from("payments")
      .select("id, provider, provider_payment_ref")
      .eq("provider", "easebuzz")
      .eq(column, value)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`payment lookup: ${error.message}`);
    if (data) return data;
  }
  return null;
}

/**
 * Refund webhook. The lookups come before anything is written: the body is unsigned, so a notification
 * that names nothing of ours leaves no row and triggers no gateway call.
 */
async function handleRefundNudge(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  p: Record<string, string>,
): Promise<Response> {
  const merchant = idParam(p.merchant_refund_id)?.toUpperCase() ?? null;
  const gatewayId = idParam(p.refund_id);

  let refund: RefundRow | null;
  let payment: PaymentRow | null = null;
  try {
    refund = await findRefund(admin, merchant, gatewayId);
    if (!refund) payment = await findPayment(admin, p);
  } catch (e) {
    console.error("[easebuzz-webhook] refund lookup failed", e instanceof Error ? e.message : e);
    return new Response("error", { status: 500 });
  }
  const target = refund ?? payment;
  if (!target) {
    console.warn(
      "[easebuzz-webhook] refund notification matches nothing of ours",
      forLog(p.merchant_refund_id || p.refund_id || p.easebuzz_id || p.easepayid || p.txnid),
    );
    return new Response("ok", { status: 200 });
  }

  const rate = await checkRateLimit(
    admin,
    `easebuzz-refund-hook:${target.id}`,
    REFUND_LIMIT,
    REFUND_WINDOW_SECONDS,
  );
  // Not 200: Easebuzz should deliver it again later.
  if (rate === "limited") return new Response("Too many requests", { status: 429 });
  if (rate === "error") return new Response("error", { status: 500 });

  const word = (p.refund_status ?? "").trim().toLowerCase();
  const eventType = `refund.${/^[a-z_ -]{1,30}$/.test(word) ? word : "notice"}`;
  const eventId = `refund:${merchant ?? gatewayId ?? `payment-${target.id}`}:${eventType}`;
  // Refund events are re-read on every delivery, also when an earlier one was finished.
  const begin = await beginEvent(admin, eventId, eventType, sanitizePayload(p));
  if (begin === "error") return new Response("error", { status: 500 });

  try {
    const note = refund
      ? await syncRefund(admin, cfg, refund)
      : payment
        ? await flagExternalRefunds(admin, cfg, payment)
        : { status: "SKIPPED" as const, note: null };
    return await finishEvent(admin, eventId, note.status, note.note);
  } catch (e) {
    return failEvent(admin, eventId, eventType, e);
  }
}

type NudgeResult = { status: "PROCESSED" | "SKIPPED"; note: string | null };

/** Re-reads one of our refunds and records the gateway's verdict. Throws when it is not known yet. */
async function syncRefund(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  refund: RefundRow,
): Promise<NudgeResult> {
  // Only an in-flight refund takes a gateway verdict here; a FAILED one is retried by staff.
  if (refund.status !== "PROCESSING") {
    return { status: "SKIPPED", note: `refund is ${refund.status}` };
  }
  const { data: pay, error: payErr } = await admin
    .from("payments")
    .select("provider, provider_payment_ref")
    .eq("id", refund.payment_id)
    .maybeSingle();
  if (payErr) throw new Error(`payment lookup: ${payErr.message}`);
  if (!pay || pay.provider !== "easebuzz" || !pay.provider_payment_ref) {
    return { status: "SKIPPED", note: "not an Easebuzz payment" };
  }
  const result = await fetchGatewayRefund(cfg, {
    easebuzzId: pay.provider_payment_ref,
    refundId: refund.id,
    providerRef: refund.provider_refund_ref,
    gatewayRefundId: refund.gateway_refund_id ?? null,
  });
  // 500, so Easebuzz delivers it again; easebuzz-reconcile re-reads it as well.
  if (!result.ok) throw new Error(`gateway re-read inconclusive: ${result.message}`);

  const verdict = mapGatewayStatus(result.refund.status);
  // A retry in flight has no stored reference yet, so the look-up can only see the attempt before it. That
  // one's failure must not fail (and bind) the running attempt.
  if (
    verdict === "failed" &&
    !refund.provider_refund_ref &&
    result.refund.merchantRefundId?.toUpperCase() !==
      merchantRefundId(refund.id, refund.attempt_count)
  ) {
    return { status: "SKIPPED", note: "an earlier attempt failed" };
  }
  await saveGatewayRefundId(admin, refund, result.refund.gatewayRefundId, "easebuzz-webhook");
  const { error: rpcErr } = await admin.rpc("fn_record_refund_gateway_result", {
    p_refund_id: refund.id,
    p_gateway_refund_id: result.refund.id,
    p_gateway_status: verdict,
    p_amount_paise: result.refund.amountPaise,
    p_error: verdict === "failed" ? "The gateway reported the refund as failed" : null,
  });
  if (rpcErr) throw new Error(rpcErr.message);
  return { status: "PROCESSED", note: null };
}

/**
 * The notification names a payment of ours but no refund of ours: probably a refund made in the Easebuzz
 * dashboard. Flags the payment for staff once per gateway refund, after the status API confirms it.
 */
async function flagExternalRefunds(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  payment: PaymentRow,
): Promise<NudgeResult> {
  if (!payment.provider_payment_ref)
    return { status: "SKIPPED", note: "payment has no gateway id" };
  const list = await listGatewayRefunds(cfg, payment.provider_payment_ref);
  if (!list.ok) {
    if (isNothingToList(list)) return { status: "SKIPPED", note: "no refund at the gateway" };
    throw new Error(`gateway re-read inconclusive: ${list.message}`);
  }
  const { data, error } = await admin.from("refunds").select("*").eq("payment_id", payment.id);
  if (error) throw new Error(`refund lookup: ${error.message}`);
  const ours: RefundRow[] = data ?? [];
  // A listed refund without a merchant id cannot be told apart from one of ours whose Easebuzz id we never
  // stored, so it is not reported while such a refund exists.
  const ambiguous = ours.some(
    (r) => !r.gateway_refund_id && (r.provider_refund_ref || r.status === "PROCESSING"),
  );

  let flagged = 0;
  for (const gw of list.refunds) {
    if (mapGatewayStatus(gw.status) === "failed") continue;
    if (!gw.merchantRefundId && ambiguous) continue;
    const isOurs = ours.some(
      (r) =>
        (gw.merchantRefundId ?? "").toUpperCase().startsWith(merchantRefundPrefix(r.id)) ||
        [gw.id, gw.gatewayRefundId].some(
          (id) => id !== null && (id === r.provider_refund_ref || id === r.gateway_refund_id),
        ),
    );
    if (isOurs) continue;
    const { data: isNew, error: flagErr } = await admin.rpc("fn_flag_external_refund", {
      p_payment_id: payment.id,
      p_gateway_refund_id: gw.gatewayRefundId ?? gw.id,
      p_amount_paise: gw.amountPaise,
      p_gateway_status: gw.status,
    });
    if (flagErr) throw new Error(`fn_flag_external_refund: ${flagErr.message}`);
    if (isNew === true) flagged += 1;
  }
  return flagged > 0
    ? { status: "PROCESSED", note: `${flagged} refund(s) made outside the app, payment flagged` }
    : { status: "SKIPPED", note: "no new refund from outside the app" };
}

async function beginEvent(
  admin: SupabaseClient,
  eventId: string,
  eventType: string,
  payload: Record<string, string>,
): Promise<"new" | "done" | "error"> {
  const { data: existing, error: existingErr } = await admin
    .from("webhook_events")
    .select("id, status")
    .eq("provider", "easebuzz")
    .eq("event_id", eventId)
    .maybeSingle();
  if (existingErr) {
    console.error(
      "[easebuzz-webhook] webhook_events lookup failed",
      existingErr.code,
      existingErr.message,
    );
    return "error";
  }
  if (existing?.status === "PROCESSED" || existing?.status === "SKIPPED") return "done";
  if (!existing) {
    const { error: insErr } = await admin.from("webhook_events").insert({
      provider: "easebuzz",
      event_id: eventId,
      event_type: eventType,
      payload,
    });
    // 23505: a concurrent delivery inserted it first; processing is idempotent.
    if (insErr && insErr.code !== "23505") {
      console.error("[easebuzz-webhook] webhook_events insert failed", insErr.code, insErr.message);
      return "error";
    }
  }
  return "new";
}

async function failEvent(admin: SupabaseClient, eventId: string, eventType: string, e: unknown) {
  const message = e instanceof Error ? e.message : "unknown";
  console.error("[easebuzz-webhook] processing failed", eventType, message);
  const { error: markErr } = await admin
    .from("webhook_events")
    .update({ status: "FAILED", error: message.slice(0, 500) })
    .eq("provider", "easebuzz")
    .eq("event_id", eventId);
  if (markErr) console.error("[easebuzz-webhook] could not mark event FAILED", markErr.message);
  return new Response("error", { status: 500 });
}

async function finishEvent(
  admin: SupabaseClient,
  eventId: string,
  status: "PROCESSED" | "SKIPPED",
  note: string | null,
) {
  const { error } = await admin
    .from("webhook_events")
    .update({ status, processed_at: new Date().toISOString(), error: note })
    .eq("provider", "easebuzz")
    .eq("event_id", eventId);
  if (error) {
    // The work above is committed and idempotent; a retry re-runs it harmlessly and marks the event.
    console.error("[easebuzz-webhook] could not mark event done", error.code, error.message);
    return new Response("error", { status: 500 });
  }
  return new Response("ok", { status: 200 });
}
