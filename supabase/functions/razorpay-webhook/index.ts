// Razorpay webhook receiver. verify_jwt = false in supabase/config.toml
// Requires: RAZORPAY_WEBHOOK_SECRET (HMAC-SHA256 signature key from Razorpay dashboard)
// Idempotent via public.webhook_events(provider, event_id).
//
// Money rule: an event is only marked PROCESSED after the payment is durably recorded. Every database
// result is checked; any failure marks the event FAILED and answers 500 so Razorpay retries. Retries are
// safe: the payment insert is idempotent on uniq_payments_provider_ref (provider, provider_payment_ref)
// and activate_allocation is a no-op unless the allocation is still PENDING_PAYMENT.
//
// payment.captured goes through public.fn_record_gateway_payment (migration 20261208093200): one
// transaction that locks the invoice and order, records the payment (always: the money was taken),
// flags an overpayment / stale order / non-payable invoice for staff, and activates a pending allocation
// only when the invoice was still payable. Until that migration is applied (PGRST202 / 42883) the
// function falls back to the step-by-step path below, which checks every result the same way.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { isMissingRpc } from "../_shared/http.ts";

/** Invoice statuses a captured payment may settle (same list as razorpay-create-order). */
const PAYABLE_STATUSES = new Set(["ISSUED", "PARTIALLY_PAID", "OVERDUE", "PARTIALLY_REFUNDED"]);

class OrderNotFound extends Error {
  constructor() {
    super("payment order not found");
    this.name = "OrderNotFound";
  }
}

interface CapturedPayment {
  id: string;
  order_id: string;
  amount: number;
  method: string | null;
  raw: Record<string, unknown>;
}

function parseCapturedPayment(entity: unknown): CapturedPayment {
  if (typeof entity !== "object" || entity === null) throw new Error("payment entity missing");
  const e = entity as Record<string, unknown>;
  if (typeof e.id !== "string" || e.id.length === 0) throw new Error("payment id missing");
  if (typeof e.order_id !== "string" || e.order_id.length === 0) {
    throw new Error("payment order_id missing");
  }
  if (typeof e.amount !== "number" || !Number.isSafeInteger(e.amount) || e.amount <= 0) {
    throw new Error("payment amount invalid");
  }
  return {
    id: e.id,
    order_id: e.order_id,
    amount: e.amount,
    method: typeof e.method === "string" ? e.method : null,
    raw: e,
  };
}

function paymentMode(method: string | null): string {
  return method === "upi"
    ? "UPI"
    : method === "card"
      ? "CARD"
      : method === "netbanking"
        ? "NETBANKING"
        : "OTHER";
}

interface WebhookEvent {
  id?: string;
  event?: string;
  payload?: {
    payment?: { entity?: unknown };
    refund?: { entity?: { id?: string; amount?: number; notes?: { refund_id?: string } } };
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const SECRET = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
  if (!SECRET) return new Response("Webhook not configured", { status: 503 });

  const signature = req.headers.get("x-razorpay-signature");
  const raw = await req.text();
  if (!signature || !(await verifyHmac(raw, signature, SECRET))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let evt: WebhookEvent;
  try {
    evt = JSON.parse(raw) as WebhookEvent;
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }
  const eventType: string = evt?.event ?? "unknown";
  // Dedupe key = entity id + event type. Several event types carry the same payment entity
  // (payment.authorized, order.paid, payment.failed, payment.captured, refund.*) and Razorpay does not
  // guarantee their order. Keying on the bare payment id let whichever arrived first occupy the key,
  // so a later payment.captured hit the "already PROCESSED" early return and the captured money was
  // never recorded. A Razorpay retry of one event keeps its type, so it still dedupes. Rows written
  // under the old bare-id key are harmless: a redelivered payment.captured is re-run and recording is
  // idempotent on provider_payment_ref (fn_record_gateway_payment answers DUPLICATE).
  const refundEntity = evt?.payload?.refund?.entity;
  const paymentEntityId = (evt?.payload?.payment?.entity as { id?: unknown } | undefined)?.id;
  const eventId: string =
    eventType.startsWith("refund.") && refundEntity?.id
      ? `refund:${refundEntity.id}:${eventType}`
      : typeof paymentEntityId === "string" && paymentEntityId
        ? `${paymentEntityId}:${eventType}`
        : evt?.id
          ? `${evt.id}:${eventType}`
          : crypto.randomUUID();

  const url = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!url || !serviceKey) return new Response("Webhook not configured", { status: 503 });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Dedupe. A lookup failure must not be read as "new event" or "already done": answer 500, retry.
  const { data: existing, error: existingErr } = await admin
    .from("webhook_events")
    .select("id, status")
    .eq("provider", "razorpay")
    .eq("event_id", eventId)
    .maybeSingle();
  if (existingErr) {
    console.error(
      "[razorpay-webhook] webhook_events lookup failed",
      existingErr.code,
      existingErr.message,
    );
    return new Response("error", { status: 500 });
  }
  if (existing?.status === "PROCESSED" || existing?.status === "SKIPPED") {
    return new Response("ok", { status: 200 });
  }
  if (!existing) {
    const { error: insErr } = await admin.from("webhook_events").insert({
      provider: "razorpay",
      event_id: eventId,
      event_type: eventType,
      payload: evt,
    });
    // 23505: a concurrent delivery of the same event inserted it first; processing below is idempotent.
    if (insErr && insErr.code !== "23505") {
      console.error("[razorpay-webhook] webhook_events insert failed", insErr.code, insErr.message);
      return new Response("error", { status: 500 });
    }
  }

  const HANDLED_EVENTS = new Set(["payment.captured", "refund.processed", "refund.failed"]);
  // Unhandled types (payment.authorized, order.paid, payment.failed, ...) are kept visible as SKIPPED
  // under their own type-specific key, so they can never stand in for a payment.captured.
  let finalStatus: "PROCESSED" | "SKIPPED" = HANDLED_EVENTS.has(eventType)
    ? "PROCESSED"
    : "SKIPPED";
  let finalNote: string | null = HANDLED_EVENTS.has(eventType) ? null : "event type not handled";
  try {
    if (eventType === "payment.captured") {
      const payment = parseCapturedPayment(evt?.payload?.payment?.entity);
      try {
        const outcome = await recordCapturedPayment(admin, payment);
        if (outcome.needsReconciliation) {
          finalNote = `needs reconciliation: ${outcome.reason ?? "flagged"}`;
          console.warn(
            "[razorpay-webhook] payment flagged for reconciliation",
            payment.id,
            outcome.reason,
          );
        }
      } catch (e) {
        if (!(e instanceof OrderNotFound)) throw e;
        // Not one of our orders (other key mode / another integration on the account). Nothing to
        // record against; keep the event visible as SKIPPED instead of retrying forever.
        finalStatus = "SKIPPED";
        finalNote = "payment order not found";
        console.warn("[razorpay-webhook] captured payment for unknown order", payment.order_id);
      }
    }
    // Gateway verdict on a refund. This is the only thing (besides the Edge Function reading the
    // same verdict from the API) that can complete or fail a gateway refund. Idempotent in the DB.
    if (eventType === "refund.processed" || eventType === "refund.failed") {
      const gw = refundEntity;
      if (!gw?.id) throw new Error("refund entity missing");
      const { data: refund, error: refundErr } = await admin
        .from("refunds")
        .select("id")
        .or(
          `provider_refund_ref.eq.${gw.id},id.eq.${gw?.notes?.refund_id ?? "00000000-0000-0000-0000-000000000000"}`,
        )
        .maybeSingle();
      if (refundErr) throw new Error(`refund lookup: ${refundErr.message}`);
      if (refund) {
        const { error: rpcErr } = await admin.rpc("fn_record_refund_gateway_result", {
          p_refund_id: refund.id,
          p_gateway_refund_id: gw.id,
          p_gateway_status: eventType === "refund.processed" ? "processed" : "failed",
          p_amount_paise: gw.amount ?? null,
          p_error:
            eventType === "refund.failed" ? "The gateway reported the refund as failed" : null,
        });
        if (rpcErr) throw new Error(rpcErr.message);
      }
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "unknown";
    console.error("[razorpay-webhook] processing failed", eventType, message);
    const { error: markErr } = await admin
      .from("webhook_events")
      .update({ status: "FAILED", error: message.slice(0, 500) })
      .eq("provider", "razorpay")
      .eq("event_id", eventId);
    if (markErr) console.error("[razorpay-webhook] could not mark event FAILED", markErr.message);
    return new Response("error", { status: 500 });
  }

  const { error: doneErr } = await admin
    .from("webhook_events")
    .update({
      status: finalStatus,
      processed_at: new Date().toISOString(),
      error: finalNote,
    })
    .eq("provider", "razorpay")
    .eq("event_id", eventId);
  if (doneErr) {
    // The work above is committed and idempotent; a retry re-runs it harmlessly and marks the event.
    console.error("[razorpay-webhook] could not mark event done", doneErr.code, doneErr.message);
    return new Response("error", { status: 500 });
  }
  return new Response("ok", { status: 200 });
});

interface CaptureOutcome {
  needsReconciliation: boolean;
  reason: string | null;
}

/** Records a captured payment. Throws on any failure (caller answers 500 so Razorpay retries). */
async function recordCapturedPayment(
  admin: SupabaseClient,
  payment: CapturedPayment,
): Promise<CaptureOutcome> {
  const { data, error } = await admin.rpc("fn_record_gateway_payment", {
    p_provider: "razorpay",
    p_order_ref: payment.order_id,
    p_payment_ref: payment.id,
    p_amount_paise: payment.amount,
    p_mode: paymentMode(payment.method),
    p_payload: payment.raw,
  });
  if (!error) {
    const out = (typeof data === "object" && data !== null ? data : {}) as {
      outcome?: unknown;
      needs_reconciliation?: unknown;
      reason?: unknown;
    };
    if (out.outcome === "ORDER_NOT_FOUND") throw new OrderNotFound();
    return {
      needsReconciliation: out.needs_reconciliation === true,
      reason: typeof out.reason === "string" ? out.reason : null,
    };
  }
  if (!isMissingRpc(error)) throw new Error(`fn_record_gateway_payment: ${error.message}`);
  return recordCapturedPaymentFallback(admin, payment);
}

/**
 * Pre-20261208093200 path (no single SQL transaction), with every result checked. The payment insert
 * is idempotent on uniq_payments_provider_ref, so a retry after a partial failure finishes the job.
 */
async function recordCapturedPaymentFallback(
  admin: SupabaseClient,
  payment: CapturedPayment,
): Promise<CaptureOutcome> {
  const { data: po, error: poErr } = await admin
    .from("payment_orders")
    .select("id, tenant_id, property_id, student_id, invoice_id, status, amount_paise")
    .eq("provider", "razorpay")
    .eq("provider_order_ref", payment.order_id)
    .maybeSingle();
  if (poErr) throw new Error(`payment_orders lookup: ${poErr.message}`);
  if (!po) throw new OrderNotFound();

  // Invoice state BEFORE this payment, to decide activation and to flag a stale checkout.
  let invoice: {
    fee_plan_id: string | null;
    status: string;
    balance_paise: number;
    deleted_at: string | null;
  } | null = null;
  if (po.invoice_id) {
    const { data: inv, error: invErr } = await admin
      .from("invoices")
      .select("fee_plan_id, status, balance_paise, deleted_at")
      .eq("id", po.invoice_id)
      .maybeSingle();
    if (invErr) throw new Error(`invoice lookup: ${invErr.message}`);
    invoice = inv;
  }

  const { data: existingPay, error: existingErr } = await admin
    .from("payments")
    .select("id, metadata")
    .eq("provider", "razorpay")
    .eq("provider_payment_ref", payment.id)
    .maybeSingle();
  if (existingErr) throw new Error(`payments lookup: ${existingErr.message}`);

  let reason: string | null;
  let activationEligible: boolean;
  if (existingPay) {
    // A retry after a partial failure: the invoice already reflects this payment, so reuse the
    // decision taken when it was first recorded (stored in its metadata). Same rule as the RPC's
    // DUPLICATE branch: only an explicit activation_eligible = true re-activates, so a payment recorded
    // before this change (no flag) can never activate a newer PENDING_PAYMENT allocation on redelivery.
    const meta = (existingPay.metadata ?? {}) as Record<string, unknown>;
    reason = typeof meta.reconciliation_reason === "string" ? meta.reconciliation_reason : null;
    activationEligible = meta.activation_eligible === true;
  } else {
    const payable = invoice !== null && !invoice.deleted_at && PAYABLE_STATUSES.has(invoice.status);
    const balanceBefore = payable && invoice ? Number(invoice.balance_paise) : 0;
    const staleOrder =
      !["CREATED", "PENDING", "PAID"].includes(String(po.status)) ||
      Number(po.amount_paise) !== payment.amount;
    reason = !po.invoice_id
      ? null
      : !payable
        ? "invoice_not_payable"
        : payment.amount > balanceBefore
          ? "exceeds_balance"
          : staleOrder
            ? "stale_order"
            : null;
    activationEligible = payable && balanceBefore > 0;

    const metadata: Record<string, unknown> = {
      ...payment.raw,
      activation_eligible: activationEligible,
    };
    if (reason) {
      metadata.needs_reconciliation = true;
      metadata.reconciliation_reason = reason;
      metadata.overpaid_paise = Math.max(payment.amount - balanceBefore, 0);
    }
    const { error: insErr } = await admin.from("payments").insert({
      tenant_id: po.tenant_id,
      property_id: po.property_id,
      student_id: po.student_id,
      invoice_id: po.invoice_id,
      payment_order_id: po.id,
      payment_number: "",
      mode: paymentMode(payment.method),
      provider: "razorpay",
      provider_payment_ref: payment.id,
      provider_order_ref: payment.order_id,
      amount_paise: payment.amount,
      status: "CAPTURED",
      paid_at: new Date().toISOString(),
      metadata,
    });
    // 23505 on uniq_payments_provider_ref: a concurrent delivery recorded it first (that delivery
    // also runs the activation below; activate_allocation is idempotent).
    if (insErr && insErr.code !== "23505") throw new Error(`payments insert: ${insErr.message}`);
  }

  if (po.status !== "PAID") {
    const { error: updErr } = await admin
      .from("payment_orders")
      .update({ status: "PAID" })
      .eq("id", po.id);
    if (updErr) throw new Error(`payment_orders update: ${updErr.message}`);
  }

  // First payment on a fresh allocation: move it (and the student, and the bed) from "waiting to pay"
  // to live, atomically (RULES.md 19.3/19.5). Guarded in the DB function by status = PENDING_PAYMENT,
  // so later rent payments are a no-op. Only a fee-plan invoice that was still payable activates:
  // paying a cancelled / already-settled invoice must never occupy a bed against an admin decision.
  if (activationEligible && invoice?.fee_plan_id) {
    const { data: pendingAlloc, error: allocErr } = await admin
      .from("allocations")
      .select("id")
      .eq("student_id", po.student_id)
      .eq("status", "PENDING_PAYMENT")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (allocErr) throw new Error(`allocation lookup: ${allocErr.message}`);
    if (pendingAlloc) {
      const { error: actErr } = await admin.rpc("activate_allocation", {
        p_allocation_id: pendingAlloc.id,
      });
      if (actErr) throw new Error(`activate_allocation: ${actErr.message}`);
    }
  }

  return { needsReconciliation: reason !== null, reason };
}

async function verifyHmac(body: string, signature: string, secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // constant-time-ish compare
  if (hex.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
