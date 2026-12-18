// Phase 10 — Unified notification dispatcher.
// Signature: { channel, templateKey, recipient, variables, eventType, tenantId, propertyId, referenceId?, locale? }
// recipient: { userId?, phone?, email? }
// Behavior:
//  1) Compute idempotency_key from (eventType, recipientIdent, templateKey, referenceId||minute-bucket).
//  2) Upsert-safe insert notifications row (PENDING). An existing SENT / DELIVERED / PENDING row is
//     deduped (PENDING = a delivery is already in flight); a FAILED row is claimed and re-sent, at most
//     MAX_ATTEMPTS attempts in total.
//  3) IN_APP → mark SENT+DELIVERED immediately (client Realtime picks it up).
//  4) SMS → prefer MSG91 Flow when MSG91_AUTH_KEY is set and templateKey is mapped;
//     else Twilio free-text if configured. WHATSAPP → Twilio. EMAIL → Resend.
//     Missing provider → { ok:false, error_code:"PROVIDER_NOT_CONFIGURED" }.
//     Configured path queues attempt, responds PENDING, delivers via EdgeRuntime.waitUntil.
//     Every provider call has a timeout. A provider 429 is not a failed attempt: the attempt row is
//     dropped (it never counts toward MAX_ATTEMPTS) and the row is rescheduled after Retry-After.
//
// Retry mode: pass { notificationId, retry: true } instead of the normal fields
// to re-dispatch an existing FAILED notification (fn_retry_notification, via the outbox below).
// Skips idempotency-key computation entirely and reuses the existing notifications row; a row that is
// no longer FAILED (already re-sent by another job) is left alone.
//
// Outbox mode (internal, pg_cron every minute via fn_invoke_notify_dispatch, migration 20261208093200):
// { action: "drain_outbox" } claims NOTIFY_EXTERNAL background_jobs (bulk fan-out and retries) in small
// batches and sends them at a per-channel pace (NOTIFY_EMAIL_PER_SECOND, NOTIFY_SMS_PER_SECOND,
// NOTIFY_WHATSAPP_PER_SECOND; defaults 2 / 5 / 5), stopping a channel for the rest of the run when the
// provider answers 429. Bounded by a time budget so a run ends before the next cron tick.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  fetchWithTimeout,
  GENERIC_ERROR,
  isTimeoutError,
  retryAfterSeconds,
} from "../_shared/http.ts";
import { sendMsg91TemplateSms } from "../_shared/msg91.ts";
import {
  channelAvailability,
  resolveChannelProvider,
  whatsappFallbackProvider,
} from "../_shared/provider-status.ts";

type Channel = "IN_APP" | "SMS" | "WHATSAPP" | "EMAIL";

interface Body {
  /**
   * provider_status: internal status probe (which channels are deliverable, no secrets). Sends nothing.
   * drain_outbox: internal outbox worker (pg_cron). Sends queued NOTIFY_EXTERNAL jobs.
   */
  action?: "provider_status" | "drain_outbox";
  channel: Channel;
  templateKey: string;
  recipient: { userId?: string; phone?: string; email?: string };
  variables?: Record<string, unknown>;
  eventType: string;
  tenantId: string;
  propertyId?: string;
  referenceId?: string;
  /** Ignored: every notification is English (owner decision D-EN, 2026-12-08). Kept for old callers. */
  locale?: string;
  /** Retry mode: re-dispatch this existing notification id instead of creating a new one. */
  notificationId?: string;
}

const MAX_ATTEMPTS = 5;
const CHANNELS: readonly Channel[] = ["IN_APP", "SMS", "WHATSAPP", "EMAIL"];

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/** Reject unless x-hostylia-internal matches INTERNAL_FUNCTION_SECRET. verify_jwt stays on. */
function isInternalCaller(req: Request): boolean {
  const expected = Deno.env.get("INTERNAL_FUNCTION_SECRET") ?? "";
  if (expected.length === 0) return false;
  const provided = req.headers.get("x-hostylia-internal") ?? "";
  return constantTimeEqual(provided, expected);
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (!isInternalCaller(req)) {
    return json({ ok: false, error_code: "UNAUTHORIZED" }, 401, cors);
  }
  try {
    const b = (await req.json()) as Body;

    // Provider availability for the Notice Composer. Same internal-secret gate as everything else here;
    // answers with booleans and safe reasons only, from the very logic the sender uses below.
    if (b.action === "provider_status") {
      return json(
        { ok: true, channels: channelAvailability(b.templateKey || "notice_broadcast") },
        200,
        cors,
      );
    }

    const url = Deno.env.get("SUPABASE_URL")?.trim();
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
    if (!url || !serviceKey) {
      console.error("[send-notification] missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
      return json({ ok: false, error_code: "INTERNAL", error: GENERIC_ERROR }, 500, cors);
    }
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (b.action === "drain_outbox") {
      return json(await drainOutbox(admin), 200, cors);
    }

    // ─── Retry mode: re-dispatch an existing notification row ────────────────
    if (b.notificationId) {
      const prepared = await prepareRetry(admin, b.notificationId);
      if (prepared.kind === "done") return json(prepared.body, prepared.status, cors);
      return dispatchAndRespond(admin, prepared.args, cors);
    }

    // ─── Normal mode: create/find a notification row, then dispatch ──────────
    const prepared = await prepareNormal(admin, b);
    if (prepared.kind === "done") return json(prepared.body, prepared.status, cors);
    return dispatchAndRespond(admin, prepared.args, cors);
  } catch (e) {
    console.error("[send-notification] unhandled", e instanceof Error ? e.message : e);
    return json({ ok: false, error_code: "INTERNAL", error: GENERIC_ERROR }, 500, cors);
  }
});

interface DispatchArgs {
  notifId: string;
  channel: Channel;
  templateKey: string;
  variables: Record<string, unknown>;
  recipient: { userId?: string; phone?: string; email?: string };
  attemptNumber: number;
}

/** Either a finished answer (deduped, bad request, ...) or a row that is ready to be delivered. */
type Prepared =
  | { kind: "done"; status: number; body: Record<string, unknown> }
  | { kind: "dispatch"; args: DispatchArgs };

const DB_ERROR: Prepared = {
  kind: "done",
  status: 500,
  body: { ok: false, error_code: "DB_ERROR", error: GENERIC_ERROR },
};

function isChannel(v: unknown): v is Channel {
  return typeof v === "string" && (CHANNELS as readonly string[]).includes(v);
}

async function countAttempts(admin: SupabaseClient, notifId: string): Promise<number | null> {
  const { count, error } = await admin
    .from("notification_attempts")
    .select("id", { count: "exact", head: true })
    .eq("notification_id", notifId);
  if (error) {
    console.error("[send-notification] attempt count failed", error.message);
    return null;
  }
  return count ?? 0;
}

/**
 * Claims a FAILED row for a new attempt (FAILED -> PENDING, conditional so two concurrent callers
 * cannot both send it). Returns the next attempt number, or a finished answer.
 */
async function claimFailedRow(
  admin: SupabaseClient,
  notifId: string,
): Promise<{ ok: true; attemptNumber: number } | { ok: false; prepared: Prepared }> {
  const attempts = await countAttempts(admin, notifId);
  if (attempts === null) return { ok: false, prepared: DB_ERROR };
  const nextAttemptNumber = attempts + 1;
  if (nextAttemptNumber > MAX_ATTEMPTS) {
    return {
      ok: false,
      prepared: {
        kind: "done",
        status: 200,
        body: { ok: false, notification_id: notifId, error_code: "MAX_ATTEMPTS_EXCEEDED" },
      },
    };
  }
  const { data: claimed, error } = await admin
    .from("notifications")
    .update({ status: "PENDING" })
    .eq("id", notifId)
    .eq("status", "FAILED")
    .select("id");
  if (error) {
    console.error("[send-notification] claim failed", error.message);
    return { ok: false, prepared: DB_ERROR };
  }
  if (!claimed || claimed.length === 0) {
    // Another caller claimed it first (or it is no longer FAILED): nothing to do.
    return {
      ok: false,
      prepared: {
        kind: "done",
        status: 200,
        body: { ok: true, notification_id: notifId, deduped: true },
      },
    };
  }
  return { ok: true, attemptNumber: nextAttemptNumber };
}

async function prepareRetry(admin: SupabaseClient, notificationId: string): Promise<Prepared> {
  const { data: notif, error: notifErr } = await admin
    .from("notifications")
    .select("*")
    .eq("id", notificationId)
    .maybeSingle();
  if (notifErr) {
    console.error("[send-notification] retry lookup failed", notifErr.message);
    return DB_ERROR;
  }
  if (!notif) {
    return {
      kind: "done",
      status: 404,
      body: { ok: false, error_code: "NOT_FOUND", error: "notification not found" },
    };
  }
  const channel: unknown = notif.channel;
  if (channel === "IN_APP" || notif.status !== "FAILED" || !isChannel(channel)) {
    // Already sent / in flight (a duplicate retry job), or nothing external to send.
    return {
      kind: "done",
      status: 200,
      body: { ok: true, notification_id: notif.id, deduped: true },
    };
  }

  const claim = await claimFailedRow(admin, notif.id);
  if (!claim.ok) return claim.prepared;

  return {
    kind: "dispatch",
    args: {
      notifId: notif.id,
      channel,
      templateKey: notif.template_key,
      variables: (notif.payload ?? {}) as Record<string, unknown>,
      recipient: {
        userId: notif.recipient_user_id ?? undefined,
        phone: notif.recipient_phone ?? undefined,
        email: notif.recipient_email ?? undefined,
      },
      attemptNumber: claim.attemptNumber,
    },
  };
}

async function markInAppDelivered(admin: SupabaseClient, notifId: string): Promise<Prepared> {
  const now = new Date().toISOString();
  const { error } = await admin
    .from("notifications")
    .update({ status: "DELIVERED", sent_at: now, delivered_at: now })
    .eq("id", notifId);
  if (error) console.error("[send-notification] in-app update failed", error.message);
  return {
    kind: "done",
    status: 200,
    body: { ok: true, notification_id: notifId, status: "DELIVERED" },
  };
}

async function prepareNormal(admin: SupabaseClient, b: Partial<Body>): Promise<Prepared> {
  const channel: unknown = b?.channel;
  if (!isChannel(channel) || !b?.templateKey || !b?.eventType || !b?.tenantId) {
    return {
      kind: "done",
      status: 400,
      body: { ok: false, error_code: "BAD_REQUEST", error: "missing fields" },
    };
  }

  const recipientIdent =
    b.recipient?.userId ?? b.recipient?.phone ?? b.recipient?.email ?? "unknown";
  const bucket = b.referenceId ?? String(Math.floor(Date.now() / 60000));
  const idempotencyKey = `${b.eventType}:${channel}:${b.templateKey}:${recipientIdent}:${bucket}`;

  const insertRow = {
    tenant_id: b.tenantId,
    property_id: b.propertyId ?? null,
    recipient_user_id: b.recipient?.userId ?? null,
    recipient_phone: b.recipient?.phone ?? null,
    recipient_email: b.recipient?.email ?? null,
    event_type: b.eventType,
    channel,
    template_key: b.templateKey,
    locale: "en",
    payload: b.variables ?? {},
    status: "PENDING",
    idempotency_key: idempotencyKey,
  };

  // Insert (idempotent on tenant_id+idempotency_key)
  const { data: existing, error: existingErr } = await admin
    .from("notifications")
    .select("id, status")
    .eq("tenant_id", b.tenantId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (existingErr) {
    console.error("[send-notification] idempotency lookup failed", existingErr.message);
    return DB_ERROR;
  }

  let notifId: string;
  let attemptNumber = 1;
  if (existing) {
    notifId = existing.id;
    if (existing.status !== "FAILED") {
      // SENT / DELIVERED: done. PENDING / PROCESSING: a delivery is already in flight (or queued);
      // sending again would duplicate the message.
      return {
        kind: "done",
        status: 200,
        body: { ok: true, notification_id: notifId, deduped: true },
      };
    }
    if (channel === "IN_APP") return markInAppDelivered(admin, notifId);
    // FAILED: an explicit re-send (e.g. "Resend invite") gets a new attempt, within MAX_ATTEMPTS.
    const claim = await claimFailedRow(admin, notifId);
    if (!claim.ok) return claim.prepared;
    attemptNumber = claim.attemptNumber;
  } else {
    const { data, error } = await admin
      .from("notifications")
      .insert(insertRow)
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") {
        // A concurrent caller created the same row a moment ago; it is delivering it.
        return { kind: "done", status: 200, body: { ok: true, deduped: true } };
      }
      console.error("[send-notification] insert failed", error.code, error.message);
      return DB_ERROR;
    }
    notifId = data.id;
    // --- Channel dispatch ---
    if (channel === "IN_APP") return markInAppDelivered(admin, notifId);
  }

  return {
    kind: "dispatch",
    args: {
      notifId,
      channel,
      templateKey: b.templateKey,
      variables: b.variables ?? {},
      recipient: b.recipient ?? {},
      attemptNumber,
    },
  };
}

// ---------------------------------------------------------------------------
// Shared dispatch core — used by the normal, retry and outbox paths.
// dispatchAndRespond: responds to the caller immediately with { ok:true, status:"PENDING" } and runs
// the attempt (attempt row + provider call) in the background via EdgeRuntime.waitUntil, so the HTTP
// response never waits on SMTP/API latency (unless the provider isn't configured at all, in which case
// the failure is reported synchronously). The outbox worker awaits runAttempt to pace and back off.
// ---------------------------------------------------------------------------
type AttemptOutcome =
  | { kind: "sent" }
  | { kind: "failed" }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  | { kind: "not_configured"; missing: string[] };

class RateLimitedError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfter: number) {
    super("provider rate limit");
    this.name = "RateLimitedError";
    this.retryAfterSeconds = retryAfter;
  }
}

class ProviderTimeoutError extends Error {
  constructor() {
    super("provider timeout");
    this.name = "ProviderTimeoutError";
  }
}

async function readJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json().catch(() => ({}));
  return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

async function postTwilio(to: string, from: string, body: string): Promise<string | null> {
  const twilioSid = Deno.env.get("TWILIO_ACCOUNT_SID") ?? "";
  const twilioTok = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
  const res = await fetchWithTimeout(
    `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${twilioSid}:${twilioTok}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    },
  );
  if (res.status === 429) {
    await res.body?.cancel();
    throw new RateLimitedError(retryAfterSeconds(res.headers.get("retry-after")));
  }
  const j = await readJsonSafe(res);
  if (!res.ok) throw new Error(typeof j.message === "string" ? j.message : "twilio_error");
  return typeof j.sid === "string" ? j.sid : null;
}

/** Digits only with country code; a bare 10-digit Indian mobile gets 91 prefixed. */
function toWhatsappPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}

/**
 * Template for the WhatsApp providers that send approved templates (MSG91, Meta).
 * WHATSAPP_NOTICE_TEMPLATE = "<name>" or "<name>:<language>" (default hello_world). hello_world has
 * no body parameters (`params` null); any other template gets {{1}} = title and {{2}} = message body.
 */
function whatsappTemplate(
  templateKey: string,
  variables: Record<string, unknown>,
  defaultLanguage: string,
  spec: string = Deno.env.get("WHATSAPP_NOTICE_TEMPLATE")?.trim() || "hello_world",
): { name: string; language: string; params: [string, string] | null } {
  const [rawName, rawLang] = spec.split(":");
  const name = rawName.trim() || "hello_world";
  const language = rawLang?.trim() || defaultLanguage;
  if (name === "hello_world") return { name, language, params: null };

  const title =
    typeof variables.title === "string" && variables.title
      ? variables.title
      : renderTemplate(templateKey + "_subject", variables);
  // WhatsApp rejects newlines / tabs / 4+ spaces inside a template parameter.
  const clean = (s: string) =>
    s
      .replace(/[\r\n\t]+/g, " ")
      .replace(/ {4,}/g, "   ")
      .trim();
  return {
    name,
    language,
    params: [clean(title) || "-", clean(renderTemplate(templateKey, variables)) || "-"],
  };
}

type Msg91TextComponent = { type: "text"; value: string; parameter_name: string };

/** First variable among `keys` that is a non-empty string or finite number, as a string. */
function firstVar(v: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const x = v[k];
    if (typeof x === "string" && x.trim()) return x;
    if (typeof x === "number" && Number.isFinite(x)) return String(x);
  }
  return null;
}

/** Rupees with 2 decimals and Indian grouping, from a rupee value or a paise value. */
function formatRupees(raw: string | null, isPaise: boolean): string | null {
  if (raw === null) return null;
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n)) return raw;
  return (isPaise ? n / 100 : n).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Rupee amount: an already-rupee variable wins, else paise / 100. */
const rupees = (rupeeKeys: string[], paiseKeys: string[]) => (v: Record<string, unknown>) =>
  formatRupees(firstVar(v, rupeeKeys), false) ?? formatRupees(firstVar(v, paiseKeys), true);
const text =
  (...keys: string[]) =>
  (v: Record<string, unknown>) =>
    firstVar(v, keys);

/** "2026-12-20" / an ISO timestamp -> "20 Dec 2026". Unparseable input is returned unchanged. */
const MONTHS_EN = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
function formatReadableDate(raw: string | null): string | null {
  if (raw === null) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  // UTC calendar fields: a date-only input ("2026-12-04") must not shift a day depending on the
  // server's local timezone.
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${day} ${MONTHS_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Date-valued variable, formatted "DD Mon YYYY"; falls back to the raw string if unparseable. */
const date =
  (...keys: string[]) =>
  (v: Record<string, unknown>) =>
    formatReadableDate(firstVar(v, keys));

/**
 * MSG91 WhatsApp named-variable templates (language en). The template name equals the templateKey.
 * Each param becomes component `body_<param>` with `parameter_name: <param>`.
 * notice_broadcast is handled separately (title / body).
 */
const MSG91_WHATSAPP_PARAMS: Record<
  string,
  { param: string; get: (v: Record<string, unknown>) => string | null }[]
> = {
  payment_receipt: [
    { param: "payment_number", get: text("payment_number") },
    { param: "amount_rupees", get: rupees(["amount_rupees"], ["amount_paise"]) },
  ],
  admission_approved: [
    { param: "name", get: text("name") },
    { param: "admission_id", get: text("admission_id") },
    { param: "hostel", get: text("hostel") },
  ],
  // return_by arrives already formatted by the caller (date + time, e.g. "17 Dec, 02:30 PM" /
  // toLocaleString); passed through as-is rather than re-parsed through date(), which would drop
  // the time component.
  gate_pass_approved: [
    { param: "name", get: text("name") },
    { param: "pass_id", get: text("pass_id") },
    { param: "return_by", get: text("return_by") },
  ],
  late_entry: [
    { param: "name", get: text("name") },
    { param: "property", get: text("property") },
    { param: "time", get: text("time") },
  ],
  pay_overdue: [
    { param: "name", get: text("name") },
    { param: "invoice", get: text("invoice", "invoice_number") },
    { param: "amount", get: rupees(["amount"], ["balance_paise", "amount_paise"]) },
    { param: "due_date", get: date("due_date") },
  ],
  staff_access_revoked: [
    { param: "name", get: text("name") },
    { param: "property", get: text("property") },
  ],
  sub_expiry: [
    { param: "name", get: text("name") },
    { param: "plan", get: text("plan", "plan_name") },
    { param: "expiry_date", get: date("expiry_date", "ends_at") },
  ],
  fee_reminder_student: [
    { param: "invoice_number", get: text("invoice_number", "invoice") },
    { param: "due_date", get: date("due_date") },
    { param: "balance_rupees", get: rupees(["balance_rupees"], ["balance_paise"]) },
  ],
  fee_reminder_parent: [
    { param: "invoice_number", get: text("invoice_number", "invoice") },
    { param: "due_date", get: date("due_date") },
  ],
};
// Alias used by the subscription scan code paths.
MSG91_WHATSAPP_PARAMS.subscription_expiry = MSG91_WHATSAPP_PARAMS.sub_expiry;

/**
 * Template parameter text: unwraps `<...>` and `{{...}}`, drops newlines / tabs / 4+ spaces (WhatsApp
 * rejects them) and never returns an empty string (WhatsApp rejects empty parameters).
 */
function cleanWhatsappParam(raw: string | null): string {
  return (
    (raw ?? "")
      .replace(/\{\{\s*([^{}]*?)\s*\}\}/g, "$1")
      .replace(/<([^<>]*)>/g, "$1")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/ {4,}/g, "   ")
      .trim() || "-"
  );
}

function msg91NamedComponents(
  params: { param: string; get: (v: Record<string, unknown>) => string | null }[],
  variables: Record<string, unknown>,
): Record<string, Msg91TextComponent> {
  const out: Record<string, Msg91TextComponent> = {};
  for (const { param, get } of params) {
    out[`body_${param}`] = {
      type: "text",
      value: cleanWhatsappParam(get(variables)),
      parameter_name: param,
    };
  }
  return out;
}

/** MSG91 WhatsApp (bulk outbound endpoint): one template message to one recipient. */
async function postMsg91Whatsapp(
  phone: string,
  templateKey: string,
  variables: Record<string, unknown>,
): Promise<string | null> {
  const authKey = Deno.env.get("MSG91_AUTH_KEY")?.trim() ?? "";
  const integratedNumber = (Deno.env.get("MSG91_INTEGRATED_NUMBER") ?? "").replace(/\D/g, "");
  // MSG91 has its own approved template: MSG91_WHATSAPP_TEMPLATE = "<name>" or "<name>:<language>"
  // (default notice_broadcast:en). Independent of WHATSAPP_NOTICE_TEMPLATE, which only the Meta path uses.
  let name: string;
  let language: string;
  let components: Record<string, Msg91TextComponent>;
  if (templateKey === "notice_broadcast") {
    const t = whatsappTemplate(
      templateKey,
      variables,
      "en",
      Deno.env.get("MSG91_WHATSAPP_TEMPLATE")?.trim() || "notice_broadcast:en",
    );
    name = t.name;
    language = t.language;
    // notice_broadcast uses named variables: {{title}} and {{body}}.
    components = t.params
      ? {
          body_title: { type: "text", value: t.params[0], parameter_name: "title" },
          body_body: { type: "text", value: t.params[1], parameter_name: "body" },
        }
      : {};
  } else {
    const params = MSG91_WHATSAPP_PARAMS[templateKey];
    // Never send an unmapped key under another template's name; the caller falls back / retries.
    if (!params) throw new Error(`MSG91 WhatsApp: no template mapping for ${templateKey}`);
    name = templateKey;
    language = "en";
    components = msg91NamedComponents(params, variables);
  }
  // WhatsApp template namespace of the MSG91 integrated number (an identifier, not a secret).
  const namespace =
    Deno.env.get("MSG91_WHATSAPP_NAMESPACE")?.trim() || "b2a58bcd_c787_4308_b346_d87bcfefc14a";

  const res = await fetchWithTimeout(
    "https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/",
    {
      method: "POST",
      headers: { authkey: authKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        integrated_number: integratedNumber,
        content_type: "template",
        payload: {
          messaging_product: "whatsapp",
          type: "template",
          template: {
            name,
            language: { code: language, policy: "deterministic" },
            namespace,
            to_and_components: [
              {
                to: [toWhatsappPhone(phone)],
                components,
              },
            ],
          },
        },
      }),
    },
  );
  if (res.status === 429) {
    await res.body?.cancel();
    throw new RateLimitedError(retryAfterSeconds(res.headers.get("retry-after")));
  }
  const j = await readJsonSafe(res);
  if (!res.ok || j.status === "fail" || j.hasError === true || j.type === "error") {
    const detail = j.errors ?? j.message;
    throw new Error(
      typeof detail === "string" && detail
        ? `MSG91 WhatsApp: ${detail}`
        : `MSG91 WhatsApp ${res.status}: ${JSON.stringify(j).slice(0, 300)}`,
    );
  }
  const data =
    typeof j.data === "object" && j.data !== null ? (j.data as Record<string, unknown>) : {};
  for (const v of [data.message_uuid, data.request_id, data.id, j.request_id, j.message_uuid]) {
    if (typeof v === "string" && v) return v;
  }
  return null;
}

/** Meta WhatsApp Cloud API: one template message (template config: see whatsappTemplate). */
async function postMetaWhatsapp(
  phone: string,
  templateKey: string,
  variables: Record<string, unknown>,
): Promise<string | null> {
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")?.trim() ?? "";
  const token = Deno.env.get("WHATSAPP_ACCESS_TOKEN")?.trim() ?? "";
  const { name, language, params } = whatsappTemplate(templateKey, variables, "en_US");

  const template: Record<string, unknown> = { name, language: { code: language } };
  if (params) {
    template.components = [
      {
        type: "body",
        parameters: [
          { type: "text", text: params[0] },
          { type: "text", text: params[1] },
        ],
      },
    ];
  }

  const res = await fetchWithTimeout(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: toWhatsappPhone(phone),
      type: "template",
      template,
    }),
  });
  if (res.status === 429) {
    await res.body?.cancel();
    throw new RateLimitedError(retryAfterSeconds(res.headers.get("retry-after")));
  }
  const j = await readJsonSafe(res);
  if (!res.ok) {
    const err = j.error;
    const msg =
      typeof err === "object" &&
      err !== null &&
      typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "whatsapp_meta_error";
    throw new Error(msg);
  }
  const messages = j.messages;
  const first = Array.isArray(messages) ? (messages[0] as { id?: unknown } | undefined) : undefined;
  return typeof first?.id === "string" ? first.id : null;
}

/** One provider call. Returns the provider reference; throws RateLimitedError / ProviderTimeoutError / Error. */
async function callProvider(
  channel: Channel,
  provider: string,
  templateKey: string,
  variables: Record<string, unknown>,
  recipient: { userId?: string; phone?: string; email?: string },
): Promise<string | null> {
  try {
    if (channel === "SMS") {
      if (!recipient.phone) throw new Error("missing_phone");
      if (provider === "msg91") {
        const sent = await sendMsg91TemplateSms(templateKey, recipient.phone, variables);
        if (!sent.ok) {
          if (sent.status === 429) throw new RateLimitedError(sent.retryAfterSeconds ?? 60);
          if (sent.timedOut) throw new ProviderTimeoutError();
          throw new Error(sent.error);
        }
        return sent.ref;
      }
      return await postTwilio(
        recipient.phone,
        Deno.env.get("TWILIO_FROM_NUMBER") ?? "",
        renderTemplate(templateKey, variables),
      );
    }
    if (channel === "WHATSAPP") {
      if (!recipient.phone) throw new Error("missing_phone");
      const sendTwilio = () =>
        postTwilio(
          `whatsapp:${recipient.phone}`,
          `whatsapp:${Deno.env.get("TWILIO_WHATSAPP_FROM") ?? ""}`,
          renderTemplate(templateKey, variables),
        );
      if (provider === "msg91") {
        try {
          return await postMsg91Whatsapp(recipient.phone, templateKey, variables);
        } catch (e) {
          // Only a definite rejection falls back. A timeout or 429 keeps its retry path, so a
          // message MSG91 may already have accepted is never sent twice.
          const fallback = whatsappFallbackProvider();
          if (!fallback || e instanceof RateLimitedError || isTimeoutError(e)) throw e;
          console.error("[send-notification] MSG91 WhatsApp rejected, falling back to", fallback);
          return fallback === "meta"
            ? await postMetaWhatsapp(recipient.phone, templateKey, variables)
            : await sendTwilio();
        }
      }
      if (provider === "meta")
        return await postMetaWhatsapp(recipient.phone, templateKey, variables);
      return await postTwilio(
        `whatsapp:${recipient.phone}`,
        `whatsapp:${Deno.env.get("TWILIO_WHATSAPP_FROM") ?? ""}`,
        renderTemplate(templateKey, variables),
      );
    }
    if (channel === "EMAIL") {
      if (!recipient.email) throw new Error("missing_email");
      const textBody = renderTemplate(templateKey, variables);
      const htmlBody = renderHtmlTemplate(templateKey, variables);
      const subject = renderTemplate(templateKey + "_subject", variables);

      const emailPayload: Record<string, unknown> = {
        from: Deno.env.get("RESEND_FROM") ?? "noreply@hostylia.com",
        to: recipient.email,
        subject,
        text: textBody,
      };
      if (htmlBody) emailPayload.html = htmlBody;

      const res = await fetchWithTimeout("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY") ?? ""}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(emailPayload),
      });
      if (res.status === 429) {
        await res.body?.cancel();
        throw new RateLimitedError(retryAfterSeconds(res.headers.get("retry-after")));
      }
      const j = await readJsonSafe(res);
      if (!res.ok) throw new Error(typeof j.message === "string" ? j.message : "resend_error");
      return typeof j.id === "string" ? j.id : null;
    }
    return null;
  } catch (e) {
    if (isTimeoutError(e)) throw new ProviderTimeoutError();
    throw e;
  }
}

/**
 * Creates the attempt row, calls the provider and records the outcome on the attempt and the
 * notification. Never throws.
 */
async function runAttempt(admin: SupabaseClient, args: DispatchArgs): Promise<AttemptOutcome> {
  const { notifId, channel, templateKey, variables, recipient, attemptNumber } = args;
  // Same decision the Notice Composer's availability check uses (_shared/provider-status.ts).
  const { provider, configured, missing } = resolveChannelProvider(channel, templateKey);

  try {
    const { data: attemptRow, error: attemptErr } = await admin
      .from("notification_attempts")
      .insert({
        notification_id: notifId,
        attempt_number: attemptNumber,
        provider,
        status: "STARTED",
        attempted_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (attemptErr) console.error("[send-notification] attempt insert failed", attemptErr.message);
    const attemptId: string | null = attemptRow?.id ?? null;

    if (!configured) {
      if (attemptId) {
        await admin
          .from("notification_attempts")
          .update({
            status: "FAILED",
            error_code: "PROVIDER_NOT_CONFIGURED",
            error_message: `Provider ${provider} for channel ${channel} has no credentials configured.`,
            completed_at: new Date().toISOString(),
          })
          .eq("id", attemptId);
      }
      await admin
        .from("notifications")
        .update({ status: "FAILED", scheduled_for: nextRetryAt(attemptNumber) })
        .eq("id", notifId);
      return { kind: "not_configured", missing };
    }

    try {
      const providerRef = await callProvider(channel, provider, templateKey, variables, recipient);
      if (attemptId) {
        await admin
          .from("notification_attempts")
          .update({
            status: "ACCEPTED",
            provider_message_ref: providerRef,
            completed_at: new Date().toISOString(),
          })
          .eq("id", attemptId);
      }
      await admin
        .from("notifications")
        .update({ status: "SENT", sent_at: new Date().toISOString() })
        .eq("id", notifId);
      return { kind: "sent" };
    } catch (err) {
      if (err instanceof RateLimitedError) {
        // Not a delivery failure: the provider refused before accepting anything. Drop the attempt so
        // it does not use up MAX_ATTEMPTS, and reschedule after Retry-After.
        if (attemptId) await admin.from("notification_attempts").delete().eq("id", attemptId);
        await admin
          .from("notifications")
          .update({
            status: "FAILED",
            scheduled_for: new Date(Date.now() + err.retryAfterSeconds * 1000).toISOString(),
          })
          .eq("id", notifId);
        return { kind: "rate_limited", retryAfterSeconds: err.retryAfterSeconds };
      }
      const timedOut = err instanceof ProviderTimeoutError;
      const msg = err instanceof Error ? err.message.slice(0, 500) : "unknown";
      if (attemptId) {
        await admin
          .from("notification_attempts")
          .update({
            status: "FAILED",
            error_code: timedOut ? "PROVIDER_TIMEOUT" : "PROVIDER_ERROR",
            error_message: msg,
            completed_at: new Date().toISOString(),
          })
          .eq("id", attemptId);
      }
      await admin
        .from("notifications")
        .update({ status: "FAILED", scheduled_for: nextRetryAt(attemptNumber) })
        .eq("id", notifId);
      return { kind: "failed" };
    }
  } catch (e) {
    // Bookkeeping failed; the stuck-PENDING sweep (fn_sweep_stuck_notifications) recovers the row.
    console.error(
      "[send-notification] attempt bookkeeping failed",
      e instanceof Error ? e.message : e,
    );
    return { kind: "failed" };
  }
}

async function dispatchAndRespond(
  admin: SupabaseClient,
  args: DispatchArgs,
  cors: Record<string, string>,
) {
  const { configured } = resolveChannelProvider(args.channel, args.templateKey);
  if (!configured) {
    const outcome = await runAttempt(admin, args);
    const hint = outcome.kind === "not_configured" ? outcome.missing.join(", ") : "";
    return json(
      {
        ok: false,
        notification_id: args.notifId,
        error_code: "PROVIDER_NOT_CONFIGURED",
        message: `${args.channel} not configured — add ${hint}.`,
      },
      200,
      cors,
    );
  }

  // Configured path — respond immediately, deliver in the background.
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(runAttempt(admin, args));
  } else {
    // Local/dev fallback (no EdgeRuntime global) — deliver inline.
    await runAttempt(admin, args);
  }

  return json({ ok: true, notification_id: args.notifId, status: "PENDING" }, 200, cors);
}

// ---------------------------------------------------------------------------
// Outbox worker (NOTIFY_EXTERNAL background_jobs)
// ---------------------------------------------------------------------------
const OUTBOX_JOB_TYPE = "NOTIFY_EXTERNAL";
const OUTBOX_BATCH = 25;
/** Stop claiming new batches after this, so a run ends before the next once-a-minute cron tick. */
const OUTBOX_BUDGET_MS = 45_000;
const OUTBOX_MAX_ROUNDS = 40;
/**
 * Hard stop for provider calls inside a run (slow providers: each call may take up to the 10 s
 * timeout). Rows not reached by then go back to the retry path, due at once. Well inside the Edge
 * Function wall-clock limit and the 150 s pg_net timeout of fn_invoke_notify_dispatch. A run may
 * outlast the next cron tick; fn_invoke_notify_dispatch skips that tick while this run's claimed jobs
 * are still PROCESSING (single flight), so two pacers never send on the same channel at once.
 */
const OUTBOX_HARD_DEADLINE_MS = 100_000;

function ratePerSecond(name: string, fallback: number): number {
  const raw = Number(Deno.env.get(name)?.trim());
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.max(raw, 0.1), 50) : fallback;
}

/** Per-channel spacing between provider calls, and a per-channel stop after a 429. */
class ChannelPacer {
  private readonly intervalMs: Record<Channel, number>;
  private readonly nextAt = new Map<Channel, number>();
  private readonly blockedUntil = new Map<Channel, number>();

  constructor() {
    this.intervalMs = {
      IN_APP: 0,
      EMAIL: 1000 / ratePerSecond("NOTIFY_EMAIL_PER_SECOND", 2),
      SMS: 1000 / ratePerSecond("NOTIFY_SMS_PER_SECOND", 5),
      WHATSAPP: 1000 / ratePerSecond("NOTIFY_WHATSAPP_PER_SECOND", 5),
    };
  }

  /** Milliseconds this channel is still blocked for (0 = free). */
  blockedFor(channel: Channel): number {
    return Math.max((this.blockedUntil.get(channel) ?? 0) - Date.now(), 0);
  }

  block(channel: Channel, seconds: number): void {
    this.blockedUntil.set(channel, Date.now() + seconds * 1000);
  }

  async wait(channel: Channel): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextAt.get(channel) ?? 0);
    this.nextAt.set(channel, at + this.intervalMs[channel]);
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  }
}

interface OutboxJob {
  id: string;
  payload: unknown;
  attempt_count: number;
}

interface JobResult {
  id: string;
  status: "COMPLETED" | "FAILED" | "CANCELLED";
  error: string | null;
  retry_after_seconds: number | null;
}

function parseJobs(raw: unknown): OutboxJob[] {
  if (!Array.isArray(raw)) return [];
  const out: OutboxJob[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const row = r as Record<string, unknown>;
    if (typeof row.id !== "string") continue;
    out.push({
      id: row.id,
      payload: row.payload,
      attempt_count: typeof row.attempt_count === "number" ? row.attempt_count : 1,
    });
  }
  return out;
}

async function prepareJob(admin: SupabaseClient, job: OutboxJob): Promise<Prepared | "invalid"> {
  if (typeof job.payload !== "object" || job.payload === null) return "invalid";
  const p = job.payload as { kind?: unknown; body?: unknown; notification_id?: unknown };
  if (p.kind === "retry" && typeof p.notification_id === "string") {
    return prepareRetry(admin, p.notification_id);
  }
  if (p.kind === "send" && typeof p.body === "object" && p.body !== null) {
    return prepareNormal(admin, p.body as Partial<Body>);
  }
  return "invalid";
}

function jobBackoffSeconds(attemptCount: number): number {
  return Math.min(60 * 2 ** Math.max(attemptCount - 1, 0), 3600);
}

async function drainOutbox(admin: SupabaseClient): Promise<Record<string, unknown>> {
  const startedAt = Date.now();
  const worker = `notify-dispatch:${crypto.randomUUID()}`;
  const pacer = new ChannelPacer();
  const counts = { claimed: 0, sent: 0, failed: 0, deferred: 0, skipped: 0, rounds: 0 };

  while (Date.now() - startedAt < OUTBOX_BUDGET_MS && counts.rounds < OUTBOX_MAX_ROUNDS) {
    counts.rounds++;
    const { data: claimedRaw, error: claimErr } = await admin.rpc("fn_claim_background_jobs", {
      p_job_type: OUTBOX_JOB_TYPE,
      p_limit: OUTBOX_BATCH,
      p_worker: worker,
    });
    if (claimErr) {
      console.error("[send-notification] outbox claim failed", claimErr.message);
      break;
    }
    const jobs = parseJobs(claimedRaw);
    counts.claimed += jobs.length;
    if (jobs.length === 0) break;

    const results: JobResult[] = [];
    const lanes = new Map<Channel, Array<{ job: OutboxJob; args: DispatchArgs }>>();

    // 1. Create / claim the notification rows (cheap DB work, in parallel).
    const prepared = await Promise.all(
      jobs.map(async (job) => {
        try {
          return { job, prepared: await prepareJob(admin, job) };
        } catch (e) {
          console.error(
            "[send-notification] outbox prepare threw",
            e instanceof Error ? e.message : e,
          );
          return { job, prepared: null };
        }
      }),
    );
    for (const { job, prepared: p } of prepared) {
      if (p === "invalid") {
        results.push({
          id: job.id,
          status: "CANCELLED",
          error: "invalid job payload",
          retry_after_seconds: null,
        });
        counts.skipped++;
      } else if (p === null || (p.kind === "done" && p.status >= 500)) {
        // Database trouble before anything was sent: retry the job with backoff.
        results.push({
          id: job.id,
          status: "FAILED",
          error: "prepare failed",
          retry_after_seconds: jobBackoffSeconds(job.attempt_count),
        });
        counts.failed++;
      } else if (p.kind === "done") {
        results.push({ id: job.id, status: "COMPLETED", error: null, retry_after_seconds: null });
        counts.skipped++;
      } else {
        const lane = lanes.get(p.args.channel) ?? [];
        lane.push({ job, args: p.args });
        lanes.set(p.args.channel, lane);
      }
    }

    // 2. Deliver: channels in parallel, each channel paced and stopped on 429. Notification-level
    //    failures go through the notification retry path, so the job itself completes.
    await Promise.all(
      [...lanes.entries()].map(async ([channel, items]) => {
        for (const { job, args } of items) {
          const overDeadline = Date.now() - startedAt > OUTBOX_HARD_DEADLINE_MS;
          const blockedMs = pacer.blockedFor(channel) || (overDeadline ? 1000 : 0);
          if (blockedMs > 0) {
            // The provider asked us to slow down (or the run is out of time): hand the row to the
            // retry path (due after the block) without calling the provider or using an attempt.
            const { error: deferErr } = await admin
              .from("notifications")
              .update({
                status: "FAILED",
                scheduled_for: new Date(Date.now() + blockedMs).toISOString(),
              })
              .eq("id", args.notifId)
              .eq("status", "PENDING");
            if (deferErr) {
              results.push({
                id: job.id,
                status: "FAILED",
                error: "defer failed",
                retry_after_seconds: Math.ceil(blockedMs / 1000),
              });
              counts.failed++;
            } else {
              results.push({
                id: job.id,
                status: "COMPLETED",
                error: overDeadline ? "deferred: run deadline" : "deferred: provider rate limit",
                retry_after_seconds: null,
              });
              counts.deferred++;
            }
            continue;
          }
          await pacer.wait(channel);
          const outcome = await runAttempt(admin, args);
          if (outcome.kind === "rate_limited") {
            pacer.block(channel, outcome.retryAfterSeconds);
            counts.deferred++;
          } else if (outcome.kind === "sent") {
            counts.sent++;
          } else {
            counts.failed++;
          }
          results.push({ id: job.id, status: "COMPLETED", error: null, retry_after_seconds: null });
        }
      }),
    );

    const { error: finishErr } = await admin.rpc("fn_finish_background_jobs", {
      p_results: results,
    });
    // Unfinished jobs stay PROCESSING and are re-claimed after the lease; send-notification dedupes.
    if (finishErr) console.error("[send-notification] outbox finish failed", finishErr.message);

    if (jobs.length < OUTBOX_BATCH) break;
  }

  return { ok: true, ...counts };
}

/** Exponential backoff for the next retry attempt: 2, 4, 8, 16, 32 minutes (capped). */
function nextRetryAt(attemptNumber: number): string {
  const minutes = Math.min(2 ** attemptNumber, 60);
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

// ---------------------------------------------------------------------------
// Plain-text templates (SMS / WhatsApp / email fallback)
// ---------------------------------------------------------------------------
function renderTemplate(key: string, vars: Record<string, unknown>): string {
  const T: Record<string, string> = {
    complaint_sla_breach_warden: "Complaint {{complaint_number}} has breached SLA.",
    complaint_sla_breach_warden_subject: "SLA Breach — Complaint {{complaint_number}}",
    complaint_sla_breach_admin: "Complaint {{complaint_number}} SLA breach (property).",
    complaint_sla_breach_admin_subject: "SLA Breach — Complaint {{complaint_number}}",
    complaint_message:
      "{{sender_name}} ({{sender_role}}) sent a message on complaint {{complaint_number}} ({{complaint_title}}): {{message_preview}}",
    complaint_message_subject:
      "New message on complaint {{complaint_number}} from {{sender_name}} ({{sender_role}})",
    complaint_resolved_submitter:
      "Your complaint {{complaint_number}} ({{complaint_title}}) is now {{status_label}}. Resolution: {{resolution_summary}} If the issue is not fixed, you can reopen the complaint within 48 hours.",
    complaint_resolved_submitter_subject: "Complaint {{complaint_number}} — {{status_label}}",
    fee_reminder_student:
      "Invoice {{invoice_number}} due {{due_date}} — balance ₹{{balance_rupees}}.",
    fee_reminder_student_subject: "Fee Reminder — Invoice {{invoice_number}} due {{due_date}}",
    fee_reminder_parent: "Reminder: invoice {{invoice_number}} for your child is due {{due_date}}.",
    fee_reminder_parent_subject: "Fee Reminder — Invoice {{invoice_number}} due {{due_date}}",
    payment_receipt: "Receipt {{payment_number}} for ₹{{amount_rupees}} received. Thank you.",
    payment_receipt_subject: "Payment Receipt {{payment_number}} — Hostylia",
    notice_broadcast_subject: "{{title}}",
    notice_broadcast: "{{body}}",
    staff_invite_subject: "You've been invited to join {{hostel_name}} on Hostylia as {{role}}",
    staff_invite:
      "Hi {{invitee_name}}, you've been invited to join {{hostel_name}} on Hostylia as {{role}}. Set your password to get started: {{setup_url}}",
    gate_event: "Gate {{direction}} recorded for pass {{pass_number}}.",
    late_entry: "Late entry on pass {{pass_number}}.",
    visitor_gate: "Visitor {{name}} — {{direction}}.",
  };
  let s = T[key] ?? key;
  const merged: Record<string, unknown> = { ...vars };
  if (typeof merged.balance_paise === "number")
    merged.balance_rupees = (merged.balance_paise as number) / 100;
  if (typeof merged.amount_paise === "number")
    merged.amount_rupees = (merged.amount_paise as number) / 100;
  for (const [k, v] of Object.entries(merged)) s = s.replaceAll(`{{${k}}}`, String(v ?? ""));
  return s;
}

// ---------------------------------------------------------------------------
// HTML email templates — rendered for the EMAIL channel only.
// Returns null when no HTML template is defined for the key (falls back to
// text-only for providers that support it, or is simply omitted).
// Variables use the same {{placeholder}} syntax as renderTemplate.
// ---------------------------------------------------------------------------
function renderHtmlTemplate(key: string, vars: Record<string, unknown>): string | null {
  const merged: Record<string, unknown> = {
    year: new Date().getFullYear().toString(),
    ...vars,
  };
  if (typeof merged.balance_paise === "number")
    merged.balance_rupees = (merged.balance_paise as number) / 100;
  if (typeof merged.amount_paise === "number")
    merged.amount_rupees = (merged.amount_paise as number) / 100;

  const H: Record<string, string> = {
    // -----------------------------------------------------------------------
    // Staff Invitation Email
    // Variables: invitee_name, hostel_name, role, invite_date, setup_url,
    //            expiry_days, year
    // -----------------------------------------------------------------------
    staff_invite: `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <title>You've Been Invited — Hostylia</title>
</head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;mso-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef2f7;">
    <tr><td align="center" style="padding:32px 16px;">

      <!-- ===== Email Card ===== -->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 32px rgba(15,31,61,0.12);">

        <!-- HEADER -->
        <tr>
          <td style="background-color:#0f1f3d;padding:20px 32px;">
            <table cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="vertical-align:middle;padding-right:10px;">
                  <div style="width:36px;height:36px;background:#2563eb;border-radius:8px;text-align:center;line-height:36px;font-size:20px;font-weight:900;color:#ffffff;display:inline-block;">H</div>
                </td>
                <td style="vertical-align:middle;">
                  <span style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:1px;font-family:Arial,Helvetica,sans-serif;">HOSTYLIA</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- ILLUSTRATION + HEADING -->
        <tr>
          <td style="padding:40px 32px 20px;text-align:center;background:#ffffff;">
            <!-- Envelope + person SVG illustration -->
            <svg width="140" height="118" viewBox="0 0 140 118" xmlns="http://www.w3.org/2000/svg" style="display:block;margin:0 auto 8px;">
              <!-- Sparkles -->
              <circle cx="22" cy="22" r="4.5" fill="#fbbf24" opacity="0.85"/>
              <circle cx="118" cy="16" r="3.5" fill="#fbbf24" opacity="0.6"/>
              <circle cx="16" cy="60" r="3" fill="#93c5fd" opacity="0.7"/>
              <circle cx="124" cy="55" r="3" fill="#93c5fd" opacity="0.7"/>
              <circle cx="38" cy="10" r="2.5" fill="#60a5fa" opacity="0.6"/>
              <circle cx="102" cy="8" r="2.5" fill="#60a5fa" opacity="0.6"/>
              <!-- Envelope shadow -->
              <ellipse cx="70" cy="115" rx="44" ry="4" fill="#cbd5e1" opacity="0.35"/>
              <!-- Letter sheet (white card peeking out) -->
              <rect x="38" y="28" width="64" height="72" rx="6" fill="white" stroke="#e2e8f0" stroke-width="1.5"/>
              <!-- Letter lines on card -->
              <rect x="50" y="44" width="40" height="4" rx="2" fill="#bfdbfe"/>
              <rect x="50" y="54" width="32" height="3" rx="1.5" fill="#dbeafe"/>
              <rect x="50" y="63" width="36" height="3" rx="1.5" fill="#dbeafe"/>
              <!-- Envelope body -->
              <rect x="15" y="52" width="110" height="62" rx="9" fill="#bfdbfe"/>
              <!-- Envelope flap (triangle) -->
              <path d="M15 52 L70 84 L125 52 Z" fill="#93c5fd"/>
              <!-- Envelope bottom fold lines -->
              <path d="M15 114 L50 88 M125 114 L90 88" stroke="#93c5fd" stroke-width="1.5" stroke-linecap="round" opacity="0.6"/>
              <!-- Person avatar circle -->
              <circle cx="70" cy="20" r="14" fill="#2563eb"/>
              <!-- Person head -->
              <circle cx="70" cy="15" r="5.5" fill="white"/>
              <!-- Person shoulders arc -->
              <path d="M59 27.5 Q70 21 81 27.5" stroke="white" stroke-width="2.5" fill="none" stroke-linecap="round"/>
            </svg>
            <h1 style="margin:12px 0 0;font-size:30px;font-weight:800;color:#0f1f3d;letter-spacing:-0.5px;font-family:Arial,Helvetica,sans-serif;">You're Invited!</h1>
          </td>
        </tr>

        <!-- BODY TEXT -->
        <tr>
          <td style="padding:4px 36px 8px;">
            <p style="margin:0 0 12px;font-size:15px;color:#334155;font-family:Arial,Helvetica,sans-serif;">Hello <strong style="color:#2563eb;">{{invitee_name}}</strong>,</p>
            <p style="margin:0 0 10px;font-size:15px;color:#334155;line-height:1.65;font-family:Arial,Helvetica,sans-serif;">
              You have been invited to join <strong>{{hostel_name}}</strong> on Hostylia.<br/>
              Your role is <strong style="color:#2563eb;">{{role}}</strong>.
            </p>
            <p style="margin:0 0 24px;font-size:15px;color:#334155;line-height:1.65;font-family:Arial,Helvetica,sans-serif;">
              Please set your password to activate your account and get started.
            </p>
          </td>
        </tr>

        <!-- CTA BUTTON -->
        <tr>
          <td style="padding:0 36px 28px;text-align:center;">
            <a href="{{setup_url}}"
               style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;font-size:16px;font-weight:700;padding:15px 44px;border-radius:8px;letter-spacing:0.3px;font-family:Arial,Helvetica,sans-serif;">
              Set Your Password
            </a>
          </td>
        </tr>

        <!-- INFO CARDS -->
        <tr>
          <td style="padding:0 36px 14px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">

              <!-- Organization row -->
              <tr>
                <td style="padding:14px 16px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
                  <table cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="vertical-align:middle;padding-right:12px;width:36px;">
                        <div style="width:36px;height:36px;background:#eff6ff;border-radius:7px;text-align:center;line-height:36px;">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-top:9px;">
                            <path d="M3 21h18M6 21V7l6-4 6 4v14M9 21v-4h6v4" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                          </svg>
                        </div>
                      </td>
                      <td style="vertical-align:middle;">
                        <p style="margin:0 0 2px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.8px;font-family:Arial,Helvetica,sans-serif;">Organization</p>
                        <p style="margin:0;font-size:14px;font-weight:600;color:#0f1f3d;font-family:Arial,Helvetica,sans-serif;">{{hostel_name}}</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

              <!-- Role row -->
              <tr>
                <td style="padding:14px 16px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
                  <table cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="vertical-align:middle;padding-right:12px;width:36px;">
                        <div style="width:36px;height:36px;background:#eff6ff;border-radius:7px;text-align:center;line-height:36px;">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-top:9px;">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                            <circle cx="12" cy="7" r="4" stroke="#2563eb" stroke-width="2"/>
                          </svg>
                        </div>
                      </td>
                      <td style="vertical-align:middle;">
                        <p style="margin:0 0 2px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.8px;font-family:Arial,Helvetica,sans-serif;">Your Role</p>
                        <p style="margin:0;font-size:14px;font-weight:600;color:#0f1f3d;font-family:Arial,Helvetica,sans-serif;">{{role}}</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

              <!-- Invited on row -->
              <tr>
                <td style="padding:14px 16px;background:#ffffff;">
                  <table cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="vertical-align:middle;padding-right:12px;width:36px;">
                        <div style="width:36px;height:36px;background:#eff6ff;border-radius:7px;text-align:center;line-height:36px;">
                          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-top:9px;">
                            <rect x="3" y="4" width="18" height="18" rx="2" stroke="#2563eb" stroke-width="2"/>
                            <line x1="16" y1="2" x2="16" y2="6" stroke="#2563eb" stroke-width="2" stroke-linecap="round"/>
                            <line x1="8" y1="2" x2="8" y2="6" stroke="#2563eb" stroke-width="2" stroke-linecap="round"/>
                            <line x1="3" y1="10" x2="21" y2="10" stroke="#2563eb" stroke-width="2"/>
                          </svg>
                        </div>
                      </td>
                      <td style="vertical-align:middle;">
                        <p style="margin:0 0 2px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.8px;font-family:Arial,Helvetica,sans-serif;">Invited On</p>
                        <p style="margin:0;font-size:14px;font-weight:600;color:#0f1f3d;font-family:Arial,Helvetica,sans-serif;">{{invite_date}}</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

            </table>
          </td>
        </tr>

        <!-- SECURE & CONFIDENTIAL NOTICE -->
        <tr>
          <td style="padding:0 36px 32px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;">
              <tr>
                <td style="padding:14px 16px;">
                  <table cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td style="vertical-align:top;padding-right:10px;width:22px;">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="margin-top:1px;">
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                        </svg>
                      </td>
                      <td style="vertical-align:top;">
                        <p style="margin:0 0 3px;font-size:13px;font-weight:700;color:#1d4ed8;font-family:Arial,Helvetica,sans-serif;">Secure &amp; Confidential</p>
                        <p style="margin:0;font-size:12px;color:#3b82f6;line-height:1.55;font-family:Arial,Helvetica,sans-serif;">This invitation link is unique to you and will expire in {{expiry_days}} days.</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- FOOTER -->
        <tr>
          <td style="background-color:#0f1f3d;padding:22px 32px;text-align:center;">
            <p style="margin:0 0 6px;font-size:12px;color:#94a3b8;font-family:Arial,Helvetica,sans-serif;">&copy; {{year}} Hostylia. All rights reserved.</p>
            <p style="margin:0;font-size:11px;color:#475569;font-family:Arial,Helvetica,sans-serif;">If you did not expect this invitation, you can safely ignore this email.</p>
          </td>
        </tr>

      </table>
      <!-- ===== End Email Card ===== -->

    </td></tr>
  </table>
</body>
</html>`,
  };

  const tmpl = H[key];
  if (!tmpl) return null;

  let s = tmpl;
  for (const [k, v] of Object.entries(merged)) s = s.replaceAll(`{{${k}}}`, String(v ?? ""));
  return s;
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}
