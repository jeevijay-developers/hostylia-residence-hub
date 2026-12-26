// Easebuzz: start a checkout for an invoice (initiateLink → access key).
// Secrets: EASEBUZZ_ENV + the matching key/salt (see _shared/easebuzz.ts). Missing → a clear 503 the UI
// surfaces, except when payment simulation mode is on for the tenant, which never needs them.
//
// Response (200):
//   { access_key, key, env, pay_url, txnid, amount_paise, currency, payment_order_id }
//   or, in simulation mode, { simulated: true, payment_id, payment_number, amount_paise, currency }.
//
// The checkout result is NEVER proof of payment. Money is recorded by the hash-verified easebuzz-webhook, or
// from Easebuzz's status API (easebuzz-reconcile, and the check of earlier checkouts below).
//
// Before a new checkout, the invoice's recent open orders are looked up at Easebuzz: a payment that was
// taken but not recorded yet is recorded now (400 "Invoice already paid"), one that is still in flight
// answers 409, so nobody pays twice while waiting. If the lookup fails, the new checkout goes ahead.
// Every call opens a fresh merchant txnid (an Easebuzz txnid is single-use), recorded as a PENDING
// payment_orders row BEFORE the gateway call so a webhook can always find it.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import { GENERIC_ERROR } from "../_shared/http.ts";
import { checkOrderAtGateway, type OrderCheck, orderIsForEnv } from "../_shared/easebuzz-record.ts";
import {
  cleanText,
  type EasebuzzConfig,
  easebuzzConfig,
  initiatePayment,
  missingConfigMessage,
  newTxnId,
  normalizePhone,
  returnUrlBase,
} from "../_shared/easebuzz.ts";

const ORDER_LIMIT = 10;
const ORDER_WINDOW_SECONDS = 600;

/** Earlier checkouts of the same invoice that are looked up before a new one is opened. */
const EARLIER_ORDERS_MAX = 3;
const EARLIER_ORDERS_WINDOW_MS = 60 * 60_000;
const EARLIER_ORDER_TIMEOUT_MS = 6_000;
/** "initiated" may also be an abandoned bank page, so it only blocks while it can still be live. */
const INITIATED_BLOCKS_MS = 10 * 60_000;

const UNAVAILABLE = "Online payment is not available right now.";

/**
 * Invoice statuses that may be paid online. VOID (cancelled), DRAFT (never issued), PAID and REFUNDED
 * (settled) are refused, and so is a soft-deleted invoice: the service role reads past RLS here, so
 * this is the only gate before a checkout (or a simulated payment) is created.
 */
const PAYABLE_STATUSES = new Set(["ISSUED", "PARTIALLY_PAID", "OVERDUE", "PARTIALLY_REFUNDED"]);

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const body = (await req.json().catch(() => ({}))) as {
      invoice_id?: unknown;
      /** Where the hosted page returns to: "web" (default) or "app" (mobile WebView). */
      client?: unknown;
    };
    const invoice_id = typeof body.invoice_id === "string" ? body.invoice_id : null;
    if (!invoice_id) return json({ error: "invoice_id required" }, 400, cors);
    const client = body.client === "app" ? "app" : "web";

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
      .select(
        "id, tenant_id, property_id, student_id, invoice_number, balance_paise, currency, status, deleted_at",
      )
      .eq("id", invoice_id)
      .maybeSingle();
    if (iErr) {
      console.error("[easebuzz-create-order] invoice lookup failed", iErr.code, iErr.message);
      return json({ error: GENERIC_ERROR }, 500, cors);
    }
    if (!inv) return json({ error: "Invoice not found" }, 404, cors);

    const { data: studentRow } = await admin
      .from("students")
      .select("id, profile_id, full_name, email, phone")
      .eq("id", inv.student_id)
      .maybeSingle();
    if (!studentRow) return json({ error: "Invoice not found" }, 404, cors);

    let allowed = studentRow.profile_id === userId;
    let guardianPhone: string | null = null;
    if (!allowed) {
      // B17: a profile can hold guardian rows in several tenants. Consider every live, portal-enabled
      // guardian row of the caller in the invoice's tenant.
      const { data: guardianRows, error: gErr } = await admin
        .from("guardians")
        .select("id, phone")
        .eq("profile_id", userId)
        .eq("tenant_id", inv.tenant_id)
        .eq("portal_access_enabled", true)
        .is("deleted_at", null);
      if (gErr) return json({ error: "Internal error" }, 500, cors);
      const guardians: { id: string; phone: string | null }[] = guardianRows ?? [];
      const guardianIds = guardians.map((g) => g.id);
      if (guardianIds.length > 0) {
        const { data: links, error: lErr } = await admin
          .from("student_guardians")
          .select("guardian_id")
          .in("guardian_id", guardianIds)
          .eq("student_id", inv.student_id)
          .eq("tenant_id", inv.tenant_id)
          .eq("portal_access_enabled", true)
          .eq("can_pay_fees", true)
          .is("unlinked_at", null)
          .limit(1);
        if (lErr) return json({ error: "Internal error" }, 500, cors);
        const link = links?.[0];
        allowed = !!link;
        guardianPhone = guardians.find((g) => g.id === link?.guardian_id)?.phone ?? null;
      }
    }
    if (!allowed) return json({ error: "Forbidden" }, 403, cors);

    // Payability (after the access check, so a stranger cannot probe invoice states).
    if (inv.status === "PAID" || (PAYABLE_STATUSES.has(inv.status) && inv.balance_paise <= 0)) {
      return json({ error: "Invoice already paid" }, 400, cors);
    }
    if (inv.deleted_at || !PAYABLE_STATUSES.has(inv.status)) {
      return json({ error: "This invoice can no longer be paid online." }, 409, cors);
    }

    // Service-role reads skip RLS, so check the student KYC gate explicitly. Only the student paying for
    // themselves is gated; a linked guardian is a different caller.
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
    // Super-Admin-controlled, per-tenant, expiring feature override. Reuses every validation above; only
    // the gateway tail is replaced by a direct CAPTURED `provider='simulated'` payment.
    // QA REL-1: refused outright while the functions run against the LIVE Easebuzz environment — a
    // simulated CAPTURED payment would settle a real invoice with no money behind it.
    const isLive = Deno.env.get("EASEBUZZ_ENV")?.trim().toLowerCase() === "prod";
    const { data: simFeature } = await admin.rpc("fn_effective_feature", {
      _tenant_id: inv.tenant_id,
      _feature_key: "payment_simulation_mode",
    });
    if (simFeature && (simFeature as { enabled?: boolean }).enabled === true) {
      if (isLive) {
        console.error(
          "[easebuzz-create-order] payment_simulation_mode is enabled with the live gateway; refused",
        );
        return json({ error: "Payment simulation is not allowed with live payments." }, 409, cors);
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
        if ((simErr as { code?: string }).code === "23505") {
          return json(
            { error: "This invoice already has a simulated payment recorded." },
            409,
            cors,
          );
        }
        console.error(
          "[easebuzz-create-order] simulated payment insert failed",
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

    const cfg = easebuzzConfig();
    if (!cfg) {
      console.error("[easebuzz-create-order]", missingConfigMessage());
      return json({ error: UNAVAILABLE }, 503, cors);
    }

    const { data: withinLimit, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket_key: `easebuzz-order:${userId}`,
      p_limit: ORDER_LIMIT,
      p_window_seconds: ORDER_WINDOW_SECONDS,
    });
    if (rlErr) {
      console.error("[easebuzz-create-order] check_rate_limit failed", rlErr.message);
      return json({ error: UNAVAILABLE }, 503, cors);
    }
    if (!withinLimit) {
      return json({ error: "Too many payment attempts. Please wait and try again." }, 429, cors);
    }

    // Payer details (Easebuzz requires name, email and phone): the caller's profile, then the guardian
    // record behind the caller's link (phone only), then the student.
    const { data: payer } = await admin
      .from("profiles")
      .select("full_name, email, phone")
      .eq("id", userId)
      .maybeSingle();
    const firstname = cleanText(payer?.full_name ?? studentRow.full_name, "Hostylia payer");
    const email =
      [payer?.email, studentRow.email].find(
        (e): e is string => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim()),
      ) ?? "payments@hostylia.com";
    const phone =
      normalizePhone(payer?.phone) ??
      normalizePhone(guardianPhone) ??
      normalizePhone(studentRow.phone);
    if (!phone) {
      return json(
        { error: "Add a 10-digit mobile number to your profile before paying online." },
        422,
        cors,
      );
    }

    const earlier = await checkEarlierOrders(admin, cfg, inv.id);
    if (earlier === "paid") return json({ error: "Invoice already paid" }, 400, cors);
    if (earlier === "confirming") {
      return json(
        {
          error:
            "A payment for this invoice is being confirmed. Please wait a few minutes before paying again.",
        },
        409,
        cors,
      );
    }

    const txnid = newTxnId();
    const { data: po, error: poErr } = await admin
      .from("payment_orders")
      .insert({
        tenant_id: inv.tenant_id,
        property_id: inv.property_id,
        student_id: inv.student_id,
        invoice_id: inv.id,
        created_by_user_id: userId,
        provider: "easebuzz",
        provider_order_ref: txnid,
        amount_paise: inv.balance_paise,
        currency: inv.currency,
        status: "PENDING",
        // One order per checkout attempt: the txnid makes the key unique.
        idempotency_key: `inv:${inv.id}:balance:${inv.balance_paise}:${cfg.env}:${txnid}`,
      })
      .select("id")
      .single();
    if (poErr || !po) {
      console.error(
        "[easebuzz-create-order] payment_orders insert failed",
        poErr?.code,
        poErr?.message,
      );
      return json({ error: GENERIC_ERROR }, 500, cors);
    }

    const ret = new URL(returnUrlBase());
    ret.searchParams.set("to", client);
    ret.searchParams.set("p", studentRow.profile_id === userId ? "student" : "parent");

    const started = await initiatePayment(cfg, {
      txnid,
      amountPaise: inv.balance_paise,
      productinfo: cleanText(`Hostel fees ${inv.invoice_number ?? ""}`, "Hostel fees"),
      firstname,
      email: email.trim(),
      phone,
      surl: ret.toString(),
      furl: ret.toString(),
      udf1: inv.id,
      udf2: po.id,
    });
    if (!started.ok) {
      // Nothing was paid against this txnid; retire the order so it never looks open.
      await admin
        .from("payment_orders")
        .update({
          status: "FAILED",
          idempotency_key: `inv:${inv.id}:${cfg.env}:${txnid}:failed`,
        })
        .eq("id", po.id);
      console.error("[easebuzz-create-order] initiateLink failed", started.message);
      if (started.timedOut) {
        return json({ error: "Payment provider timed out, please retry." }, 504, cors);
      }
      return json({ error: "Payment gateway unavailable. Try again." }, 502, cors);
    }

    return json(
      {
        access_key: started.accessKey,
        key: cfg.key,
        env: cfg.env,
        pay_url: `${cfg.payBase}/pay/${started.accessKey}`,
        txnid,
        amount_paise: inv.balance_paise,
        currency: inv.currency,
        payment_order_id: po.id,
      },
      200,
      cors,
    );
  } catch (e) {
    console.error("[easebuzz-create-order] unhandled", e instanceof Error ? e.message : e);
    return json({ error: GENERIC_ERROR }, 500, cors);
  }
});

/**
 * Looks up the invoice's recent open checkouts at Easebuzz, in parallel and bounded. "preinitiated" (opened,
 * nothing paid), dropped and failed ones never block a new checkout; neither does a failed lookup.
 */
async function checkEarlierOrders(
  admin: SupabaseClient,
  cfg: EasebuzzConfig,
  invoiceId: string,
): Promise<"paid" | "confirming" | "clear"> {
  const { data, error } = await admin
    .from("payment_orders")
    .select("id, provider_order_ref, idempotency_key, created_at")
    .eq("invoice_id", invoiceId)
    .eq("provider", "easebuzz")
    .eq("status", "PENDING")
    .gte("created_at", new Date(Date.now() - EARLIER_ORDERS_WINDOW_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(EARLIER_ORDERS_MAX);
  if (error) {
    console.warn("[easebuzz-create-order] earlier orders lookup failed", error.message);
    return "clear";
  }
  const orders = (data ?? []).filter((o) => orderIsForEnv(o.idempotency_key, cfg.env));
  const checks = await Promise.all(
    orders.map(async (o): Promise<{ check: OrderCheck; ageMs: number }> => {
      const ageMs = Date.now() - Date.parse(o.created_at);
      try {
        const check = await checkOrderAtGateway(
          admin,
          cfg,
          o,
          "easebuzz-create-order",
          EARLIER_ORDER_TIMEOUT_MS,
        );
        return { check, ageMs };
      } catch (e) {
        console.warn(
          "[easebuzz-create-order] earlier order check failed",
          e instanceof Error ? e.message : e,
        );
        return { check: { state: "unavailable" }, ageMs };
      }
    }),
  );
  if (checks.some(({ check }) => check.state === "paid")) return "paid";
  const inFlight = checks.some(
    ({ check, ageMs }) =>
      check.state === "pending" ||
      // Easebuzz says paid but we could not record it: staff are told, and a second payment must not start.
      check.state === "unrecorded" ||
      (check.state === "initiated" && ageMs < INITIATED_BLOCKS_MS),
  );
  return inFlight ? "confirming" : "clear";
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}
