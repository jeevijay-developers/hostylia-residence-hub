// B12 (Mobile v2 backend contract): record-cash-payment.
//
// POST { invoice_id, mode, amount_paise, offline_reference?, cheque_date?, notes?, idempotency_key }
//   -> 200 { ok: true, payment_id, payment_number, amount_paise, replayed,
//            receipt: { status: "generated" | "exists" | "failed" | "missing", path: string | null } }
//   -> { ok: false, code, error, details? } with the contract status codes.
//
// Web parity with recordManualPayment (src/lib/finance.functions.ts):
//   1. public.fn_record_cash_payment runs with the CALLER's JWT, so auth.uid() is the staff member and
//      record_manual_payment's own can_create_payments check decides (HOSTEL_ADMIN, ACCOUNTANT, or a
//      WARDEN granted payments_create). The same transaction stores the idempotency key on the payment
//      and writes the MANUAL_PAYMENT_RECORDED audit row, so a retry with the same key returns the first
//      payment (replayed: true) with no new side effects.
//   2. On a first recording, the receipt is generated through the same core generate-receipt uses
//      (../_shared/receipt.ts): HTML upload to `receipts`, documents row, PAYMENT_RECEIPT notifications.
//      A receipt failure never undoes the payment; it is reported as receipt.status = "failed".
//   3. On a replay, nothing is re-recorded. If the receipt documents row exists it is reported as
//      receipt.status = "exists"; if the lookup succeeded and there is none (the first call committed
//      the payment but crashed before the receipt), the receipt is generated now, exactly as on a first
//      recording ("generated" / "failed"). "missing" only when the lookup itself failed.
// The service-role client is used only for check_rate_limit, the receipt core (after the RPC proved the
// caller may record payments on this invoice) and the replay documents lookup for that payment.
// Online payments are never marked successful here; only the existing manual path is used.
//
// verify_jwt = true (default; no config.toml entry). Secrets: SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY (provided by the Edge runtime), INTERNAL_FUNCTION_SECRET (receipt
// notifications, already set for send-notification).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  checkRateLimit,
  fail,
  GENERIC_ERROR,
  getCaller,
  ok,
  readJsonBody,
  SIGN_IN_AGAIN,
  validationFailed,
} from "../_shared/http.ts";
import { generateReceipt } from "../_shared/receipt.ts";

const RATE_LIMIT = 60;
const RATE_WINDOW_SECONDS = 600;
const LOG_TAG = "record-cash-payment";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));

// Same rules as web recordPaymentSchema (src/schemas/finance.ts) plus the idempotency key.
const requestSchema = z.object({
  invoice_id: z.string().uuid(),
  mode: z.enum(["CASH", "CHEQUE", "BANK_TRANSFER", "UPI", "OTHER"]),
  amount_paise: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  offline_reference: optionalText(120),
  cheque_date: z
    .string()
    .date()
    .optional()
    .nullable()
    .or(z.literal(""))
    .transform((v) => (v && v.length > 0 ? v : null)),
  notes: optionalText(500),
  idempotency_key: z.string().uuid(),
});

const rpcResultSchema = z.object({
  payment_id: z.string().uuid(),
  payment_number: z.string(),
  amount_paise: z.number().int(),
  invoice_id: z.string().uuid().nullable(),
  student_id: z.string().uuid(),
  replayed: z.boolean(),
});

/** RPC hint (contract 0.3) -> HTTP status. Anything unknown is a 500 INTERNAL. */
const HINT_STATUS: Record<string, number> = {
  NOT_AUTHENTICATED: 401,
  PAYMENT_FORBIDDEN: 403,
  INVOICE_NOT_FOUND: 404,
  INVOICE_NOT_PAYABLE: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  AMOUNT_EXCEEDS_BALANCE: 422,
  PAYMENT_AMOUNT_INVALID: 422,
  PAYMENT_MODE_INVALID: 422,
  IDEMPOTENCY_KEY_INVALID: 400,
  PAYMENT_REFERENCE_INVALID: 400,
  PAYMENT_NOTES_INVALID: 400,
};

type ReceiptStatus = {
  status: "generated" | "exists" | "failed" | "missing";
  path: string | null;
};

/** Receipt core (../_shared/receipt.ts). Never throws: a failure is reported, never undoes the payment. */
async function createReceipt(admin: SupabaseClient, paymentId: string): Promise<ReceiptStatus> {
  try {
    const generated = await generateReceipt(admin, paymentId, LOG_TAG);
    if (!generated.ok) {
      console.warn(`[${LOG_TAG}] receipt generation failed`, generated.error);
      return { status: "failed", path: null };
    }
    return { status: "generated", path: generated.path };
  } catch (e) {
    console.warn(`[${LOG_TAG}] receipt generation threw`, e instanceof Error ? e.message : e);
    return { status: "failed", path: null };
  }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "Use POST", cors);

  try {
    const caller = await getCaller(req);
    if (!caller) return fail(401, "UNAUTHORIZED", SIGN_IN_AGAIN, cors);
    const userId = caller.user.id;

    const raw = await readJsonBody(req);
    if (raw === null) return validationFailed("Request body must be JSON", cors);
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) return validationFailed("Invalid payment request", cors, parsed.error);
    const input = parsed.data;

    const admin = adminClient();
    const rate = await checkRateLimit(
      admin,
      `cash-payment:${userId}`,
      RATE_LIMIT,
      RATE_WINDOW_SECONDS,
    );
    if (rate === "error") return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    if (rate === "limited") {
      return fail(
        429,
        "RATE_LIMITED",
        "Too many payments recorded. Wait a few minutes and try again.",
        cors,
      );
    }

    const { data, error } = await caller.client.rpc("fn_record_cash_payment", {
      p_request_id: input.idempotency_key,
      p_invoice_id: input.invoice_id,
      p_mode: input.mode,
      p_amount_paise: input.amount_paise,
      p_offline_reference: input.offline_reference,
      p_cheque_date: input.cheque_date,
      p_notes: input.notes,
    });
    if (error) {
      const hint = typeof error.hint === "string" ? error.hint : "";
      const status = HINT_STATUS[hint];
      if (status === 401) return fail(401, "UNAUTHORIZED", SIGN_IN_AGAIN, cors);
      if (status === 400) return validationFailed(error.message, cors);
      if (status) return fail(status, hint, error.message, cors);
      console.error(`[${LOG_TAG}] fn_record_cash_payment failed`, error.code, error.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }

    const result = rpcResultSchema.safeParse(data);
    if (!result.success) {
      console.error(`[${LOG_TAG}] unexpected RPC result shape`, result.error.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
    const pay = result.data;

    let receipt: ReceiptStatus;
    if (pay.replayed) {
      const { data: doc, error: docErr } = await admin
        .from("documents")
        .select("storage_path")
        .eq("owner_type", "RECEIPT")
        .eq("owner_id", pay.payment_id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (docErr) console.warn(`[${LOG_TAG}] receipt lookup failed`, docErr.message);
      const path = (doc as { storage_path?: string | null } | null)?.storage_path ?? null;
      if (path) {
        receipt = { status: "exists", path };
      } else if (docErr) {
        // Unknown whether a receipt exists: do not regenerate (that would re-send notifications).
        receipt = { status: "missing", path: null };
      } else {
        // The first call committed the payment but never produced a receipt (for example it crashed
        // before generateReceipt). Mobile cannot call generate-receipt itself, so finish it here.
        receipt = await createReceipt(admin, pay.payment_id);
      }
    } else {
      receipt = await createReceipt(admin, pay.payment_id);
    }

    return ok(
      {
        payment_id: pay.payment_id,
        payment_number: pay.payment_number,
        amount_paise: pay.amount_paise,
        replayed: pay.replayed,
        receipt,
      },
      cors,
    );
  } catch (e) {
    console.error(`[${LOG_TAG}] unhandled`, e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
});
