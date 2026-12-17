// Easebuzz webhook receiver (Transaction Webhook + Refund Webhook). verify_jwt = false in config.toml.
// Easebuzz only calls URLs on the merchant's registered domain, so it reaches this function through the
// web app's forwarder (src/routes/api/easebuzz/webhook.ts), which passes the raw body through untouched.
// Idempotent via public.webhook_events(provider, event_id).
//
// Transaction webhook: form POST with the same fields as the payment response. Authentic only when the
// reverse hash (salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key) matches AND `key`
// is our merchant key (Easebuzz WooCommerce plugin, update_webhook.php). status 'success' records the
// payment through public.fn_record_gateway_payment (one transaction: record, flag, activate).
//
// Refund webhook: its payload format is not publicly documented, so its body is never trusted. It only
// tells us WHICH refund to re-read; the verdict comes from Easebuzz's refund status API (server-to-server,
// hash-signed request) and is recorded by fn_record_refund_gateway_result.
//
// Money rule: an event is only marked PROCESSED after the payment is durably recorded. Any database
// failure marks the event FAILED and answers 500 so Easebuzz retries; recording is idempotent on
// uniq_payments_provider_ref (provider, provider_payment_ref).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import {
  easebuzzConfig,
  type EasebuzzConfig,
  parseGatewayBody,
  paymentModeFromEasebuzz,
  rupeesToPaise,
  verifyReverseHash,
} from "../_shared/easebuzz.ts";
import { fetchGatewayRefund, mapGatewayStatus } from "../_shared/easebuzz-refund.ts";

/** Fields never stored (masked card data is still card data). */
const DROP_FIELDS = new Set(["hash", "cardnum", "card_number", "name_on_card", "card_token"]);

function sanitize(p: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (!DROP_FIELDS.has(k)) out[k] = v;
  return out;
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

  const raw = await req.text();
  let p = parseGatewayBody(raw, req.headers.get("content-type"));
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (isRefundNotification(p)) return handleRefundNudge(admin, cfg, p);

  if (!p.txnid || !p.hash) return new Response("Invalid payload", { status: 400 });
  let authentic = p.key === cfg.key && (await verifyReverseHash(p, cfg.salt));
  if (!authentic && raw.includes("%25")) {
    // The WooCommerce plugin url-decodes the body once more before parsing; accept that encoding too.
    const alt = parseGatewayBody(decodeURIComponent(raw), "application/x-www-form-urlencoded");
    if (alt.key === cfg.key && (await verifyReverseHash(alt, cfg.salt))) {
      p = alt;
      authentic = true;
    }
  }
  if (!authentic) return new Response("Invalid signature", { status: 401 });

  const status = (p.status ?? "").trim().toLowerCase();
  const paymentRef = p.easepayid || p.easebuzz_id || "";
  const eventType = `transaction.${status || "unknown"}`;
  const eventId = `${paymentRef || p.txnid}:${eventType}`;

  const begin = await beginEvent(admin, eventId, eventType, sanitize(p));
  if (begin === "error") return new Response("error", { status: 500 });
  if (begin === "done") return new Response("ok", { status: 200 });

  let finalStatus: "PROCESSED" | "SKIPPED" = status === "success" ? "PROCESSED" : "SKIPPED";
  let finalNote: string | null =
    status === "success" ? null : `status ${status || "missing"} not recorded`;
  try {
    if (status === "success") {
      const amountPaise = rupeesToPaise(p.amount);
      if (!paymentRef) throw new Error("easepayid missing");
      if (amountPaise === null || amountPaise <= 0) throw new Error("amount invalid");
      const { data, error } = await admin.rpc("fn_record_gateway_payment", {
        p_provider: "easebuzz",
        p_order_ref: p.txnid,
        p_payment_ref: paymentRef,
        p_amount_paise: amountPaise,
        p_mode: paymentModeFromEasebuzz(p.mode),
        p_payload: sanitize(p),
      });
      if (error) throw new Error(`fn_record_gateway_payment: ${error.message}`);
      const out = (typeof data === "object" && data !== null ? data : {}) as {
        outcome?: unknown;
        needs_reconciliation?: unknown;
        reason?: unknown;
      };
      if (out.outcome === "ORDER_NOT_FOUND") {
        // Not one of our txnids (another integration on the account / other environment).
        finalStatus = "SKIPPED";
        finalNote = "payment order not found";
        console.warn("[easebuzz-webhook] captured payment for unknown txnid", p.txnid);
      } else if (out.needs_reconciliation === true) {
        finalNote = `needs reconciliation: ${typeof out.reason === "string" ? out.reason : "flagged"}`;
        console.warn(
          "[easebuzz-webhook] payment flagged for reconciliation",
          paymentRef,
          out.reason,
        );
      }
    }
  } catch (e) {
    return failEvent(admin, eventId, eventType, e);
  }
  return finishEvent(admin, eventId, finalStatus, finalNote);
});

/** Refund webhook: find our refund, re-read it from the API, record that verdict. */
async function handleRefundNudge(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  p: Record<string, string>,
): Promise<Response> {
  const merchant = (p.merchant_refund_id ?? "").trim().toUpperCase();
  const gatewayId = (p.refund_id ?? "").trim();
  const eventType = `refund.${(p.refund_status ?? "notice").trim().toLowerCase() || "notice"}`;
  const eventId = `refund:${merchant || gatewayId || crypto.randomUUID()}:${eventType}`;

  // Our merchant_refund_id is "<refund uuid hex>A<attempt>": recover the uuid from it.
  const hex = /^([0-9A-F]{32})A\d+$/.exec(merchant)?.[1];
  const refundUuid = hex
    ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase()
    : null;
  if (!refundUuid && !gatewayId) return new Response("ok", { status: 200 });

  const begin = await beginEvent(admin, eventId, eventType, sanitize(p));
  if (begin === "error") return new Response("error", { status: 500 });

  try {
    let query = admin.from("refunds").select("id, payment_id, status, provider_refund_ref");
    query = refundUuid ? query.eq("id", refundUuid) : query.eq("provider_refund_ref", gatewayId);
    const { data: refund, error } = await query.maybeSingle();
    if (error) throw new Error(`refund lookup: ${error.message}`);
    if (!refund) return finishEvent(admin, eventId, "SKIPPED", "refund not found");
    // Only an in-flight refund takes a gateway verdict here; a FAILED one is retried by staff.
    if (refund.status !== "PROCESSING") {
      return finishEvent(admin, eventId, "SKIPPED", `refund is ${refund.status}`);
    }
    const { data: pay, error: payErr } = await admin
      .from("payments")
      .select("provider, provider_payment_ref")
      .eq("id", refund.payment_id)
      .maybeSingle();
    if (payErr) throw new Error(`payment lookup: ${payErr.message}`);
    if (!pay || pay.provider !== "easebuzz" || !pay.provider_payment_ref) {
      return finishEvent(admin, eventId, "SKIPPED", "not an Easebuzz payment");
    }
    const result = await fetchGatewayRefund(cfg, {
      easebuzzId: pay.provider_payment_ref,
      refundId: refund.id,
      providerRef: refund.provider_refund_ref,
    });
    if (!result.ok) {
      // Staff can still "Check status"; the next notification re-reads it again.
      return finishEvent(
        admin,
        eventId,
        "PROCESSED",
        `gateway re-read inconclusive: ${result.message}`,
      );
    }
    const verdict = mapGatewayStatus(result.refund.status);
    const { error: rpcErr } = await admin.rpc("fn_record_refund_gateway_result", {
      p_refund_id: refund.id,
      p_gateway_refund_id: result.refund.id,
      p_gateway_status: verdict,
      p_amount_paise: result.refund.amountPaise,
      p_error: verdict === "failed" ? "The gateway reported the refund as failed" : null,
    });
    if (rpcErr) throw new Error(rpcErr.message);
    return finishEvent(admin, eventId, "PROCESSED", null);
  } catch (e) {
    return failEvent(admin, eventId, eventType, e);
  }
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
