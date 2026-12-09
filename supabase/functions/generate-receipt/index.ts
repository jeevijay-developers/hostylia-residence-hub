// Generates a self-contained, styled HTML payment receipt (matches the
// approved Hostylia receipt design), uploads it to the `receipts` bucket,
// and registers a documents row. Delivery goes through send-notification.
//
// The core (access check, render, upload, documents row, notifications) lives in
// ../_shared/receipt.ts so record-cash-payment (B12) runs the exact same path.
// Access (B12/B17): student, fee-paying guardian of the payment's tenant, hostel admin /
// accountant, or staff with can_create_payments on the payment's property. Staff who cannot read the
// payment (a Warden with Cash collection) only for a payment they recorded themself.
//
// Abuse limits (audit finding 43):
//   * check_rate_limit receipt:{user} 120 / 600 s per caller (429) before any payment read (staff
//     recording many cash payments on a collection day stay well inside it), and receipt-self:{user}
//     20 / 600 s for students / guardians;
//   * staff (and super admin) regenerate the receipt and trigger its notifications as before;
//   * the student / a fee-paying guardian get the stored receipt's path. When none exists yet it is
//     rendered once, without notifications, so a client can never re-send receipt messages.
import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import { checkRateLimit, GENERIC_ERROR } from "../_shared/http.ts";
import { existingReceiptPath, generateReceipt, receiptAccess } from "../_shared/receipt.ts";

const RECEIPT_LIMIT = 120;
const RECEIPT_SELF_LIMIT = 20;
const RECEIPT_WINDOW_SECONDS = 600;

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    let payload: { payment_id?: unknown };
    try {
      payload = (await req.json()) as { payment_id?: unknown };
    } catch {
      return json({ error: "payment_id required" }, 400, cors);
    }
    const payment_id = payload?.payment_id;
    if (typeof payment_id !== "string" || !payment_id) {
      return json({ error: "payment_id required" }, 400, cors);
    }

    const authz = req.headers.get("Authorization") ?? "";
    const token = /^Bearer\s+(\S+)$/i.exec(authz)?.[1];
    if (!token) return json({ error: "Unauthorized" }, 401, cors);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("[generate-receipt] missing Supabase env");
      return json({ error: GENERIC_ERROR }, 500, cors);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: userErr } = await userClient.auth.getUser(token);
    const userId = userRes?.user?.id;
    if (userErr || !userId) return json({ error: "Unauthorized" }, 401, cors);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const limited = await checkRateLimit(
      admin,
      `receipt:${userId}`,
      RECEIPT_LIMIT,
      RECEIPT_WINDOW_SECONDS,
    );
    if (limited !== "allowed") return rateLimitedResponse(limited, cors);

    const access = await receiptAccess(userClient, admin, userId, payment_id);
    if (!access.ok) return json({ error: access.error }, access.status, cors);

    if (access.kind === "self") {
      const selfLimited = await checkRateLimit(
        admin,
        `receipt-self:${userId}`,
        RECEIPT_SELF_LIMIT,
        RECEIPT_WINDOW_SECONDS,
      );
      if (selfLimited !== "allowed") return rateLimitedResponse(selfLimited, cors);
      const existing = await existingReceiptPath(admin, payment_id);
      if (!existing.ok) return json({ error: GENERIC_ERROR }, 500, cors);
      if (existing.path) return json({ ok: true, path: existing.path }, 200, cors);
      const rendered = await generateReceipt(admin, payment_id, "generate-receipt", false);
      if (!rendered.ok) return json({ error: rendered.error }, rendered.status, cors);
      return json({ ok: true, path: rendered.path }, 200, cors);
    }

    const result = await generateReceipt(admin, payment_id);
    if (!result.ok) return json({ error: result.error }, result.status, cors);

    return json({ ok: true, path: result.path }, 200, cors);
  } catch (e) {
    console.error("[generate-receipt] unhandled", e instanceof Error ? e.message : e);
    return json({ error: GENERIC_ERROR }, 500, cors);
  }
});

function rateLimitedResponse(outcome: "limited" | "error", cors: Record<string, string>) {
  return outcome === "limited"
    ? json({ error: "Too many receipt requests. Please wait and try again." }, 429, cors)
    : json({ error: "Receipts are unavailable right now. Try again." }, 503, cors);
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}
