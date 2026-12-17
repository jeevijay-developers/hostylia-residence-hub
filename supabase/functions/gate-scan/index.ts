// B3 (Mobile v2 backend contract): gate-scan.
//
// POST { pass_id, token, direction, idempotency_key, device_id? }            (QR scan)
//   or { pass_number, code, direction, idempotency_key, device_id? }   (GPM1 manual code)
//   -> 200 { ok: true, gate_event_id, gate_pass_id, student_id, student_name, pass_number,
//            direction, status, is_late, event_at, replayed }
//   -> { ok: false, code, error, details? } with the contract status codes.
//
// The scan itself is public.fn_scan_gate_pass (QR) or public.fn_scan_gate_pass_by_code (manual code,
// migration 20261209090300; both share private.gate_pass_scan_apply), called with the CALLER's JWT (anon key + the
// caller's Authorization header), so auth.uid() is the scanning staff member and the RPC's own
// permission checks (can_manage_gate_events + is_hostel_admin / can_edit_gate_passes) decide.
// The manual-code RPC resolves the pass number only inside that scope, counts wrong codes per caller
// in the database (10 per 15 minutes) and answers every miss with the same GATE_PASS_CODE_INVALID, so
// this function adds no oracle: it maps that answer to 422 and GATE_MANUAL_RATE_LIMITED to 429.
// The service-role client is used only for check_rate_limit and the read-only guardian / property
// lookup that builds the late-entry SMS.
//
// SMS path (one per event): this function sends the guardian late_entry SMS for scans made through
// it. Since the Collab step web scanGatePass also calls this function once B3 is live (its own SMS
// stays only on the legacy pre-B3 path), so each late entry is texted once. In-app rows come from the B1
// trigger on gate_events, never from here.
//
// verify_jwt = true (default; no config.toml entry). Secrets used: SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY (all provided by the Edge runtime), INTERNAL_FUNCTION_SECRET (already set
// for send-notification).
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";

const RATE_LIMIT = 120;
const RATE_WINDOW_SECONDS = 60;
const DEFAULT_TIMEZONE = "Asia/Kolkata";

const scanSchema = z.object({
  pass_id: z.string().uuid(),
  token: z.string().min(8).max(200),
  direction: z.enum(["IN", "OUT"]),
  idempotency_key: z.string().uuid(),
  device_id: z.string().trim().max(100).optional(),
});

/** GPM1 manual entry. Shape only: normalisation and the code format check live in the RPC. */
const codeScanSchema = z.object({
  pass_number: z.string().trim().min(1).max(40),
  code: z.string().trim().min(1).max(20),
  direction: z.enum(["IN", "OUT"]),
  idempotency_key: z.string().uuid(),
  device_id: z.string().trim().max(100).optional(),
});

/** fn_scan_gate_pass_by_code answers a wrong / unknown pass or code with this instead of raising. */
const codeMissSchema = z.object({ error_code: z.string(), message: z.string().optional() });

const scanResultSchema = z.object({
  gate_event_id: z.string().uuid(),
  gate_pass_id: z.string().uuid(),
  student_id: z.string().uuid(),
  student_name: z.string().nullable(),
  pass_number: z.string().nullable(),
  direction: z.enum(["IN", "OUT"]),
  status: z.string(),
  is_late: z.boolean(),
  event_at: z.string(),
  replayed: z.boolean(),
});
type ScanResult = z.infer<typeof scanResultSchema>;

/** RPC hint (contract 0.3) -> HTTP status. Anything unknown is a 500 INTERNAL. */
const HINT_STATUS: Record<string, number> = {
  NOT_AUTHENTICATED: 401,
  GATE_FORBIDDEN: 403,
  GATE_PASS_NOT_FOUND: 404,
  GATE_PASS_ALREADY_OUT: 409,
  GATE_PASS_NOT_APPROVED: 409,
  GATE_PASS_NOT_ACTIVE: 409,
  GATE_PASS_QR_EXPIRED: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  GATE_PASS_TOKEN_INVALID: 422,
  GATE_PASS_NO_QR: 422,
  GATE_DIRECTION_INVALID: 400,
  IDEMPOTENCY_KEY_INVALID: 400,
  GATE_PASS_CODE_INVALID: 422,
  GATE_MANUAL_RATE_LIMITED: 429,
};

function env(name: string): string {
  const v = Deno.env.get(name)?.trim();
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function fail(
  status: number,
  code: string,
  error: string,
  cors: Record<string, string>,
  details?: Record<string, unknown>,
): Response {
  return json({ ok: false, code, error, ...(details ? { details } : {}) }, status, cors);
}

/** Clock time in the property timezone, same output as web formatGateTime; never throws. */
function formatGateTime(at: Date, timezone: string | null | undefined): string {
  const zone = timezone?.trim() || DEFAULT_TIMEZONE;
  const format = (timeZone: string) =>
    at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone });
  try {
    return format(zone);
  } catch {
    return format(DEFAULT_TIMEZONE);
  }
}

/**
 * Guardian late-entry SMS (web scanGatePass parity). Best-effort: logs and swallows every error.
 * Recipients: linked (unlinked_at IS NULL), can_view_gate_events, guardian not deleted, with a phone.
 * Sent through send-notification with the caller's JWT client + x-hostylia-internal, exactly like the
 * web dispatchNotification; referenceId matches web so send-notification dedupes across retries.
 */
async function sendLateEntrySms(
  admin: SupabaseClient,
  userClient: SupabaseClient,
  result: ScanResult,
): Promise<void> {
  try {
    const internalSecret = Deno.env.get("INTERNAL_FUNCTION_SECRET")?.trim();
    if (!internalSecret) {
      console.warn("[gate-scan] INTERNAL_FUNCTION_SECRET not set; late-entry SMS skipped");
      return;
    }
    const { data: gp, error: gpErr } = await admin
      .from("gate_passes")
      .select("tenant_id, property_id, properties(name, timezone)")
      .eq("id", result.gate_pass_id)
      .maybeSingle();
    if (gpErr || !gp) {
      console.warn("[gate-scan] pass lookup for SMS failed", gpErr?.message);
      return;
    }
    const property = (
      gp as { properties?: { name?: string | null; timezone?: string | null } | null }
    ).properties;

    const { data: links, error: linkErr } = await admin
      .from("student_guardians")
      .select("can_view_gate_events, guardians(phone, deleted_at)")
      .eq("student_id", result.student_id)
      .eq("tenant_id", gp.tenant_id)
      .is("unlinked_at", null);
    if (linkErr) {
      console.warn("[gate-scan] guardian lookup for SMS failed", linkErr.message);
      return;
    }

    const variables = {
      name: result.student_name ?? "Student",
      property: property?.name ?? "hostel",
      time: formatGateTime(new Date(result.event_at), property?.timezone),
      pass_number: result.pass_number,
    };
    const phones = new Set<string>();
    for (const row of links ?? []) {
      if (!row.can_view_gate_events) continue;
      const g = (
        row as { guardians?: { phone?: string | null; deleted_at?: string | null } | null }
      ).guardians;
      if (!g || g.deleted_at) continue;
      const phone = g.phone?.trim();
      if (phone) phones.add(phone);
    }

    await Promise.allSettled(
      [...phones].flatMap((phone) => [
        (async () => {
          const { error } = await userClient.functions.invoke("send-notification", {
            body: {
              channel: "SMS",
              templateKey: "late_entry",
              recipient: { phone },
              variables,
              eventType: "LATE_ENTRY",
              tenantId: gp.tenant_id,
              propertyId: gp.property_id,
              referenceId: `${result.gate_event_id}-late-sms-${phone.slice(-4)}`,
            },
            headers: { "x-hostylia-internal": internalSecret },
          });
          if (error) console.warn("[gate-scan] late-entry SMS dispatch failed", error.message);
        })(),
        (async () => {
          const { error } = await userClient.functions.invoke("send-notification", {
            body: {
              channel: "WHATSAPP",
              templateKey: "late_entry",
              recipient: { phone },
              variables,
              eventType: "LATE_ENTRY",
              tenantId: gp.tenant_id,
              propertyId: gp.property_id,
              referenceId: `${result.gate_event_id}-late-whatsapp-${phone.slice(-4)}`,
            },
            headers: { "x-hostylia-internal": internalSecret },
          });
          if (error) console.warn("[gate-scan] late-entry WhatsApp dispatch failed", error.message);
        })(),
      ]),
    );
  } catch (e) {
    console.warn("[gate-scan] late-entry SMS failed", e instanceof Error ? e.message : e);
  }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") {
    return fail(405, "METHOD_NOT_ALLOWED", "Use POST", cors);
  }

  try {
    const authz = req.headers.get("Authorization") ?? "";
    const token = authz.toLowerCase().startsWith("bearer ") ? authz.slice(7).trim() : "";
    if (!token) return fail(401, "UNAUTHORIZED", "Sign in again to continue", cors);

    const url = env("SUPABASE_URL");
    const userClient = createClient(url, env("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userRes, error: userErr } = await userClient.auth.getUser(token);
    const userId = userRes?.user?.id;
    if (userErr || !userId) return fail(401, "UNAUTHORIZED", "Sign in again to continue", cors);

    let raw: unknown;
    try {
      raw = await req.json();
    } catch {
      return fail(400, "VALIDATION_FAILED", "Request body must be JSON", cors, { issues: [] });
    }
    const isCodeScan =
      typeof raw === "object" && raw !== null && "pass_number" in raw && !("pass_id" in raw);
    const parsed = isCodeScan ? codeScanSchema.safeParse(raw) : scanSchema.safeParse(raw);
    if (!parsed.success) {
      return fail(400, "VALIDATION_FAILED", "Invalid scan request", cors, {
        issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    const input = parsed.data;
    const deviceId = input.device_id && input.device_id.length > 0 ? input.device_id : null;

    const admin = createClient(url, env("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: allowed, error: rlErr } = await admin.rpc("check_rate_limit", {
      p_bucket_key: `gate-scan:${userId}`,
      p_limit: RATE_LIMIT,
      p_window_seconds: RATE_WINDOW_SECONDS,
    });
    if (rlErr) {
      console.error("[gate-scan] rate limit check failed", rlErr.message);
      return fail(500, "INTERNAL", "Something went wrong. Try again.", cors);
    }
    if (allowed !== true) {
      return fail(429, "RATE_LIMITED", "Too many scans. Wait a minute and try again.", cors);
    }

    const rpcName = "pass_number" in input ? "fn_scan_gate_pass_by_code" : "fn_scan_gate_pass";
    const { data, error } =
      "pass_number" in input
        ? await userClient.rpc("fn_scan_gate_pass_by_code", {
            p_pass_number: input.pass_number,
            p_code: input.code,
            p_direction: input.direction,
            p_idempotency_key: input.idempotency_key,
            p_device_id: deviceId,
          })
        : await userClient.rpc("fn_scan_gate_pass", {
            p_pass_id: input.pass_id,
            p_token: input.token,
            p_direction: input.direction,
            p_idempotency_key: input.idempotency_key,
            p_device_id: deviceId,
          });
    if (error) {
      // Manual code body before migration 20261209090300 is applied.
      if (
        rpcName === "fn_scan_gate_pass_by_code" &&
        (error.code === "PGRST202" || error.code === "42883")
      ) {
        return fail(501, "NOT_AVAILABLE", "Manual code entry is not available yet", cors);
      }
      const hint = typeof error.hint === "string" ? error.hint : "";
      const status = HINT_STATUS[hint];
      if (status === 401) return fail(401, "UNAUTHORIZED", "Sign in again to continue", cors);
      if (status === 400)
        return fail(400, "VALIDATION_FAILED", error.message, cors, { issues: [] });
      if (status) return fail(status, hint, error.message, cors);
      console.error(`[gate-scan] ${rpcName} failed`, error.code, error.message);
      return fail(500, "INTERNAL", "Something went wrong. Try again.", cors);
    }

    const miss = codeMissSchema.safeParse(data);
    if (miss.success) {
      const status = HINT_STATUS[miss.data.error_code] ?? 422;
      return fail(status, miss.data.error_code, "Pass not found or code invalid", cors);
    }

    const result = scanResultSchema.safeParse(data);
    if (!result.success) {
      console.error("[gate-scan] unexpected RPC result shape", result.error.message);
      return fail(500, "INTERNAL", "Something went wrong. Try again.", cors);
    }

    if (result.data.is_late && result.data.direction === "IN" && !result.data.replayed) {
      await sendLateEntrySms(admin, userClient, result.data);
    }

    return json({ ok: true, ...result.data }, 200, cors);
  } catch (e) {
    console.error("[gate-scan] unhandled", e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", "Something went wrong. Try again.", cors);
  }
});
