// Razorpay: create checkout order for an invoice.
// Requires secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET.
// If they aren't set, this returns a clear 503 the UI surfaces — except when
// payment simulation mode is enabled for the tenant, which never needs them.
import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import { fetchWithTimeout, GENERIC_ERROR, isTimeoutError } from "../_shared/http.ts";

const ORDER_LIMIT = 10;
const ORDER_WINDOW_SECONDS = 600;
const RAZORPAY_TIMEOUT_MS = 10_000;

/**
 * Invoice statuses that may be paid online. VOID (cancelled), DRAFT (never issued), PAID and REFUNDED
 * (settled) are refused, and so is a soft-deleted invoice: the service role reads past RLS here, so
 * this is the only gate before a Razorpay order (or a simulated payment) is created.
 */
const PAYABLE_STATUSES = new Set(["ISSUED", "PARTIALLY_PAID", "OVERDUE", "PARTIALLY_REFUNDED"]);

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const { invoice_id } = await req.json();
    if (!invoice_id) return json({ error: "invoice_id required" }, 400, cors);

    const authz = req.headers.get("Authorization") ?? "";
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { global: { headers: { Authorization: authz } } },
    );

    const { data: userRes, error: userErr } = await supabase.auth.getUser();
    const userId = userRes?.user?.id;
    if (userErr || !userId) return json({ error: "Unauthorized" }, 401, cors);

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: inv, error: iErr } = await admin
      .from("invoices")
      .select("id, tenant_id, property_id, student_id, balance_paise, currency, status, deleted_at")
      .eq("id", invoice_id)
      .maybeSingle();
    if (iErr) {
      console.error("[razorpay-create-order] invoice lookup failed", iErr.code, iErr.message);
      return json({ error: GENERIC_ERROR }, 500, cors);
    }
    if (!inv) return json({ error: "Invoice not found" }, 404, cors);

    const { data: studentRow } = await admin
      .from("students")
      .select("id, profile_id")
      .eq("id", inv.student_id)
      .maybeSingle();
    if (!studentRow) return json({ error: "Invoice not found" }, 404, cors);

    let allowed = studentRow.profile_id === userId;
    if (!allowed) {
      // B17: a profile can hold guardian rows in several tenants, so `.maybeSingle()` on
      // profile_id alone refused (or mis-checked) multi-tenant parents. Consider every live,
      // portal-enabled guardian row of the caller in the invoice's tenant.
      const { data: guardianRows, error: gErr } = await admin
        .from("guardians")
        .select("id")
        .eq("profile_id", userId)
        .eq("tenant_id", inv.tenant_id)
        .eq("portal_access_enabled", true)
        .is("deleted_at", null);
      if (gErr) return json({ error: "Internal error" }, 500, cors);
      const guardianIds = (guardianRows ?? []).map((g: { id: string }) => g.id);
      if (guardianIds.length > 0) {
        const { data: links, error: lErr } = await admin
          .from("student_guardians")
          .select("id")
          .in("guardian_id", guardianIds)
          .eq("student_id", inv.student_id)
          .eq("tenant_id", inv.tenant_id)
          .eq("portal_access_enabled", true)
          .eq("can_pay_fees", true)
          .is("unlinked_at", null)
          .limit(1);
        if (lErr) return json({ error: "Internal error" }, 500, cors);
        allowed = (links ?? []).length > 0;
      }
    }
    if (!allowed) return json({ error: "Forbidden" }, 403, cors);

    // Payability (after the access check, so a stranger cannot probe invoice states). Covers the
    // simulation branch, the PENDING-order reuse branch and the new-order branch below.
    if (inv.status === "PAID" || (PAYABLE_STATUSES.has(inv.status) && inv.balance_paise <= 0)) {
      return json({ error: "Invoice already paid" }, 400, cors);
    }
    if (inv.deleted_at || !PAYABLE_STATUSES.has(inv.status)) {
      return json({ error: "This invoice can no longer be paid online." }, 409, cors);
    }

    // This function reads with the service role, so RLS can't enforce the
    // student KYC gate here — check it explicitly. Only the student paying
    // for themselves is gated; a linked guardian is a different caller.
    if (studentRow.profile_id === userId) {
      const { data: kycVerified, error: kycErr } = await admin.rpc("is_student_kyc_verified", {
        _user_id: userId,
      });
      if (kycErr) return json({ error: "Could not verify KYC status" }, 500, cors);
      if (kycVerified !== true) {
        return json({ error: "Complete your KYC to access this feature." }, 403, cors);
      }
    }

    // --- Temporary payment simulation mode -----------------------------
    // Super-Admin-controlled, per-tenant, expiring feature override (never a
    // plan_features default — see tenant_feature_overrides / fn_effective_feature).
    // Reuses every validation above unchanged (invoice, balance, ownership, KYC);
    // only the "call Razorpay" tail is replaced. No Razorpay API call, no fake
    // webhook event — a real `payments` row is inserted directly, status
    // CAPTURED, provider 'simulated', which the existing trg_payments_recalc_invoice
    // trigger picks up automatically, exactly like a real captured payment.
    //
    // QA REL-1 (defence in depth): there is one Supabase project for every app build, and the flag is
    // the only switch, so it is refused outright while the function holds LIVE Razorpay keys — a
    // simulated CAPTURED payment would settle a real invoice with no money behind it. Read the key id
    // once here; the Razorpay path below reuses it.
    const KEY_ID = Deno.env.get("RAZORPAY_KEY_ID");
    const { data: simFeature } = await admin.rpc("fn_effective_feature", {
      _tenant_id: inv.tenant_id,
      _feature_key: "payment_simulation_mode",
    });
    if (simFeature && (simFeature as { enabled?: boolean }).enabled === true) {
      if (KEY_ID?.startsWith("rzp_live_")) {
        console.error(
          "[razorpay-create-order] payment_simulation_mode is enabled with live Razorpay keys; refused",
        );
        return json(
          { error: "Payment simulation is not allowed with live Razorpay keys." },
          409,
          cors,
        );
      }
      const { data: simPayment, error: simErr } = await admin
        .from("payments")
        .insert({
          tenant_id: inv.tenant_id,
          property_id: inv.property_id,
          student_id: inv.student_id,
          invoice_id: inv.id,
          payment_number: "",
          mode: "OTHER",
          provider: "simulated",
          provider_payment_ref: `SIM-${crypto.randomUUID()}`,
          amount_paise: inv.balance_paise,
          status: "CAPTURED",
          paid_at: new Date().toISOString(),
          metadata: { simulated: true, created_by_user_id: userId },
        })
        .select("id, payment_number, amount_paise")
        .single();
      if (simErr) {
        // uniq_simulated_payment_per_invoice — one simulated payment per invoice.
        if ((simErr as { code?: string }).code === "23505") {
          return json(
            { error: "This invoice already has a simulated payment recorded." },
            409,
            cors,
          );
        }
        console.error(
          "[razorpay-create-order] simulated payment insert failed",
          simErr.code,
          simErr.message,
        );
        return json({ error: GENERIC_ERROR }, 500, cors);
      }
      return json(
        {
          simulated: true as const,
          payment_id: simPayment.id,
          payment_number: simPayment.payment_number,
          amount_paise: simPayment.amount_paise,
          currency: inv.currency,
        },
        200,
        cors,
      );
    }
    // --- End simulation mode --------------------------------------------

    const KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!KEY_ID || !KEY_SECRET) {
      return json(
        { error: "Razorpay is not configured — add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET." },
        503,
        cors,
      );
    }

    // Scoped to the current key's mode (test/live, per Razorpay's standard
    // rzp_test_/rzp_live_ key-id prefix) — without this, a PENDING order
    // created under test keys would get reused (and its stale order_id
    // handed back paired with a live key_id) after switching RAZORPAY_KEY_ID/
    // SECRET from test to live, which Razorpay's Checkout rejects with a
    // generic "Something went wrong" (an order only ever belongs to the
    // mode/account that created it).
    const mode = KEY_ID.startsWith("rzp_live_") ? "live" : "test";
    const idempotencyKey = `inv:${invoice_id}:balance:${inv.balance_paise}:${mode}`;

    const { data: existingPo } = await admin
      .from("payment_orders")
      .select("id, provider_order_ref")
      .eq("invoice_id", inv.id)
      .eq("provider", "razorpay")
      .eq("status", "PENDING")
      .eq("amount_paise", inv.balance_paise)
      .eq("idempotency_key", idempotencyKey)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingPo?.provider_order_ref) {
      return json(
        {
          order_id: existingPo.provider_order_ref,
          key_id: KEY_ID,
          amount_paise: inv.balance_paise,
          currency: inv.currency,
          payment_order_id: existingPo.id,
        },
        200,
        cors,
      );
    }

    const { data: withinLimit, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket_key: `razorpay-order:${userId}`,
      p_limit: ORDER_LIMIT,
      p_window_seconds: ORDER_WINDOW_SECONDS,
    });
    if (rlErr) return json({ error: "Rate limit check failed" }, 503, cors);
    if (!withinLimit) {
      return json({ error: "Too many payment attempts. Please wait and try again." }, 429, cors);
    }

    const basic = btoa(`${KEY_ID}:${KEY_SECRET}`);
    let rzp: Response;
    let order: { id?: unknown; error?: { code?: unknown; description?: unknown } } = {};
    try {
      rzp = await fetchWithTimeout(
        "https://api.razorpay.com/v1/orders",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${basic}`,
          },
          body: JSON.stringify({
            amount: inv.balance_paise,
            currency: inv.currency,
            notes: { invoice_id: inv.id, student_id: inv.student_id },
          }),
        },
        RAZORPAY_TIMEOUT_MS,
      );
      const parsed: unknown = await rzp.json().catch(() => ({}));
      if (typeof parsed === "object" && parsed !== null) order = parsed as typeof order;
    } catch (e) {
      // No payment_orders row is written: the client's retry goes through the idempotency_key /
      // existingPo path, and an orphaned Razorpay order costs nothing.
      if (isTimeoutError(e)) {
        console.error("[razorpay-create-order] Razorpay order request timed out");
        return json({ error: "Payment provider timed out, please retry." }, 504, cors);
      }
      console.error(
        "[razorpay-create-order] Razorpay order request failed",
        e instanceof Error ? e.message : e,
      );
      return json({ error: "Payment gateway unavailable. Try again." }, 502, cors);
    }
    if (!rzp.ok || typeof order.id !== "string" || order.id.length === 0) {
      console.error(
        "[razorpay-create-order] gateway error",
        rzp.status,
        order.error?.code,
        order.error?.description,
      );
      return json({ error: "Payment gateway unavailable. Try again." }, 502, cors);
    }
    const orderId: string = order.id;

    const insertOrder = () =>
      admin
        .from("payment_orders")
        .insert({
          tenant_id: inv.tenant_id,
          property_id: inv.property_id,
          student_id: inv.student_id,
          invoice_id: inv.id,
          created_by_user_id: userId,
          provider: "razorpay",
          provider_order_ref: orderId,
          amount_paise: inv.balance_paise,
          currency: inv.currency,
          status: "PENDING",
          idempotency_key: idempotencyKey,
        })
        .select("id")
        .single();

    let { data: po, error: poErr } = await insertOrder();
    if (poErr?.code === "23505") {
      // UNIQUE (tenant_id, idempotency_key): an earlier order for this invoice at the same balance
      // holds the key. Either a concurrent request just opened it (PENDING: hand that one back, our
      // fresh Razorpay order is simply never used), or it is finished (PAID / FAILED / EXPIRED /
      // CANCELLED) and the balance has come back to the same amount, e.g. after a partial refund.
      // A finished order is never reused, so retire its key and insert once more.
      const { data: holder, error: holderErr } = await admin
        .from("payment_orders")
        .select("id, status, provider_order_ref, amount_paise")
        .eq("tenant_id", inv.tenant_id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (holderErr) {
        console.error(
          "[razorpay-create-order] idempotency holder lookup failed",
          holderErr.code,
          holderErr.message,
        );
        return json({ error: GENERIC_ERROR }, 500, cors);
      }
      if (
        holder?.status === "PENDING" &&
        holder.provider_order_ref &&
        Number(holder.amount_paise) === Number(inv.balance_paise)
      ) {
        return json(
          {
            order_id: holder.provider_order_ref,
            key_id: KEY_ID,
            amount_paise: inv.balance_paise,
            currency: inv.currency,
            payment_order_id: holder.id,
          },
          200,
          cors,
        );
      }
      if (holder && holder.status !== "PENDING" && holder.status !== "CREATED") {
        const { error: retireErr } = await admin
          .from("payment_orders")
          .update({ idempotency_key: `${idempotencyKey}:retired:${holder.id}` })
          .eq("id", holder.id)
          .eq("idempotency_key", idempotencyKey)
          .not("status", "in", "(PENDING,CREATED)");
        if (retireErr) {
          console.error(
            "[razorpay-create-order] idempotency key retire failed",
            retireErr.code,
            retireErr.message,
          );
          return json({ error: GENERIC_ERROR }, 500, cors);
        }
      }
      ({ data: po, error: poErr } = await insertOrder());
    }
    if (poErr || !po) {
      console.error(
        "[razorpay-create-order] payment_orders insert failed",
        poErr?.code,
        poErr?.message,
      );
      return json({ error: GENERIC_ERROR }, 500, cors);
    }

    return json(
      {
        order_id: orderId,
        key_id: KEY_ID,
        amount_paise: inv.balance_paise,
        currency: inv.currency,
        payment_order_id: po.id,
      },
      200,
      cors,
    );
  } catch (e) {
    console.error("[razorpay-create-order] unhandled", e instanceof Error ? e.message : e);
    return json({ error: GENERIC_ERROR }, 500, cors);
  }
});

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}
