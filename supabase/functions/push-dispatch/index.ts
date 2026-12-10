// B16 (Mobile v2 backend contract): push-dispatch.
//
// Internal worker, never called by apps. pg_cron runs public.fn_invoke_push_dispatch() every minute; when a
// PUSH_NOTIFICATION job is due it POSTs here through pg_net with the Vault INTERNAL_FUNCTION_SECRET in
// `x-hostylia-internal` (the fn_dispatch_notification pattern).
//
// POST { limit?: 1..500 (default 500) }
//   -> 200 { ok: true, claimed, sent, skipped, failed, pruned_tokens, rounds }
//   -> 401 UNAUTHORIZED (missing / wrong internal secret), 400 VALIDATION_FAILED, 405, 500 INTERNAL
//
// Counters (jobs, not messages):
//   claimed        jobs claimed this run;
//   sent           jobs where Expo accepted at least one ticket;
//   skipped        jobs finished without sending (row dismissed / read / not readable / no tokens / bad payload);
//   failed         jobs that reached no device (rescheduled with backoff, dead-lettered, or every ticket rejected);
//   pruned_tokens  tokens deleted (DeviceNotRegistered, or repeated unknown ticket errors).
//
// Flow: claim (fn_claim_background_jobs, FOR UPDATE SKIP LOCKED) -> load rows + tokens + badge
// (fn_push_dispatch_payloads, same readability rule as the bell) -> one Expo message per token, POSTed in
// chunks of 100 (up to EXPO_CONCURRENCY requests in flight, paced under EXPO_MAX_PER_SECOND) -> handle
// tickets -> finish every job (fn_finish_background_jobs) -> claim again while the queue was full and
// the loop budget allows (MAX_ROUNDS). Gate pushes are claimed first: the BEFORE INSERT trigger
// trg_background_jobs_push_priority (migration 20261208093200) gives them a lower priority number, and
// fn_claim_background_jobs orders by priority. A crash after claiming
// leaves jobs PROCESSING; the claim RPC re-claims them after the lease (attempt_count bounds retries). A rare
// duplicate push after a crash mid-send is accepted (contract B16).
//
// verify_jwt = false (config.toml). Secrets: INTERNAL_FUNCTION_SECRET (already set for send-notification),
// EXPO_ACCESS_TOKEN (optional unless "enhanced push security" is enabled on the Expo project; sent as a
// Bearer token when present), SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (runtime-provided).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  fail,
  GENERIC_ERROR,
  ok,
  readJsonBody,
  retryAfterSeconds,
  validationFailed,
} from "../_shared/http.ts";

const JOB_TYPE = "PUSH_NOTIFICATION";
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_CHUNK_SIZE = 100;
const EXPO_TIMEOUT_MS = 20_000;
/** Expo push requests in flight at once. */
const EXPO_CONCURRENCY = 3;
/** Stay under Expo's per-project limit (~600 notifications / second). */
const EXPO_MAX_PER_SECOND = 500;
/** Stop starting new Expo requests after this; well inside the Edge Function wall-clock limit. */
const SEND_BUDGET_MS = 90_000;
/** Do not claim another batch after this, so a run normally ends before the next cron tick. */
const LOOP_BUDGET_MS = 50_000;
/** Claim -> send -> finish cycles per invocation (MAX_ROUNDS x limit jobs at most). */
const MAX_ROUNDS = 10;
const MAX_BACKOFF_SECONDS = 3600;
const PRUNE_AFTER_FAILURES = 5;
const FINISH_CHUNK_SIZE = 500;
const TITLE_MAX = 120;
const BODY_MAX = 400;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Contract §1.1 entity keys (+ legacy `pass_id`, §1.2). Only uuid values are forwarded. */
const ENTITY_KEYS = [
  "gate_pass_id",
  "gate_event_id",
  "visitor_id",
  "document_id",
  "complaint_id",
  "refund_id",
  "leave_request_id",
  "invoice_id",
  "payment_id",
  "notice_id",
  "conversation_id",
  "ticket_id",
  "allocation_id",
  "pass_id",
  // B24 (20261208092100): plan expiry (admin -> billing) and parent sign-in review (admin).
  "subscription_id",
  "review_id",
  "guardian_id",
] as const;

const AUDIENCES = ["STUDENT", "PARENT", "WARDEN", "ADMIN", "ACCOUNTANT"] as const;
type Audience = (typeof AUDIENCES)[number];

const requestSchema = z.object({
  limit: z.number().int().min(1).max(500).default(500),
});

const jobSchema = z.object({
  id: z.string().uuid(),
  payload: z.unknown(),
  attempt_count: z.number().int(),
  max_attempts: z.number().int(),
});
type Job = z.infer<typeof jobSchema>;

const jobPayloadSchema = z.object({ notification_id: z.string().uuid() });

const rowSchema = z.object({
  notification_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  property_id: z.string().uuid().nullable(),
  recipient_user_id: z.string().uuid(),
  event_type: z.string(),
  template_key: z.string(),
  // jsonb; a non-object payload (legacy / malformed row) is treated as {} rather than failing the batch.
  payload: z
    .unknown()
    .transform((v): Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : {},
    ),
  is_read: z.boolean(),
  is_readable: z.boolean(),
  unread_count: z.number().int(),
  tokens: z.array(z.string()).nullable(),
});
type NotificationRow = z.infer<typeof rowSchema>;

const ticketSchema = z.union([
  z.object({ status: z.literal("ok"), id: z.string().optional() }),
  z.object({
    status: z.literal("error"),
    message: z.string().optional(),
    details: z.object({ error: z.string().optional() }).passthrough().optional(),
  }),
]);
type Ticket = z.infer<typeof ticketSchema>;

const expoResponseSchema = z.object({ data: z.array(ticketSchema) });

type JobStatus = "COMPLETED" | "FAILED" | "CANCELLED";
interface JobResult {
  id: string;
  status: JobStatus;
  error: string | null;
  retry_after_seconds: number | null;
}

interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  data: Record<string, string | null>;
  sound: "default";
  priority: "high";
  channelId: string;
  badge?: number;
}

interface Outgoing {
  jobId: string;
  token: string;
  message: ExpoMessage;
}

/** Per-message outcome after the Expo call. */
type Delivery =
  | { kind: "ok" }
  // request-level failure, rate limit, provider credentials; retryAfter (seconds) from Expo's 429
  | { kind: "transient"; reason: string; retryAfter?: number }
  | { kind: "dead_token" } // DeviceNotRegistered
  | { kind: "rejected"; reason: string }; // permanent for this message (MessageTooBig, unknown error)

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

function isInternalCaller(req: Request): boolean {
  const expected = Deno.env.get("INTERNAL_FUNCTION_SECRET") ?? "";
  if (expected.length === 0) return false;
  const provided = req.headers.get("x-hostylia-internal") ?? "";
  return constantTimeEqual(provided, expected);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

/** §1.2: "replace `_` with a space and use title case". */
function titleFromEventType(eventType: string): string {
  return eventType
    .toLowerCase()
    .split("_")
    .filter((w) => w.length > 0)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * §1.4 Android channels. Mirrored in SQL by public.fn_notification_push_category (migration
 * 20261208092000, B23): the push mutes in notification_preferences are keyed by these same names
 * and applied at enqueue time. Change both together.
 */
function channelFor(eventType: string): string {
  if (eventType.startsWith("GATE_") || eventType === "LATE_ENTRY" || eventType === "VISITOR_GATE")
    return "gate";
  if (
    eventType.startsWith("FEE_") ||
    eventType.startsWith("PAYMENT_") ||
    eventType.startsWith("REFUND_")
  ) {
    return "fees";
  }
  if (eventType.startsWith("COMPLAINT_")) return "complaints";
  if (eventType.startsWith("NOTICE_")) return "notices";
  if (eventType.startsWith("CHAT_")) return "chat";
  return "general";
}

function isAudience(v: unknown): v is Audience {
  return typeof v === "string" && (AUDIENCES as readonly string[]).includes(v);
}

/** Legacy rows whose recipient is always one role (contract §1.2 / §1.5). */
const FIXED_AUDIENCE: Readonly<Record<string, Audience>> = {
  KYC_APPROVED: "STUDENT",
  KYC_REJECTED: "STUDENT",
  COMPLAINT_RESOLVED: "ADMIN",
  REFUND_PENDING_APPROVAL: "ADMIN",
  SUPPORT_TICKET_RESOLVED: "ADMIN",
  REFUND_PENDING_VERIFICATION: "WARDEN",
};

/**
 * `payload.audience`, else the §1.2 legacy fallbacks that are fixed per event, else the recipient role the
 * template key names (`fee_reminder_student`, `leave_request_submitted_student`, `complaint_sla_breach_warden`,
 * `support_ticket_resolved_admin`, ...); else null (mobile decides from the active workspace).
 */
function audienceFor(row: NotificationRow, payload: Record<string, unknown>): Audience | null {
  if (isAudience(payload.audience)) return payload.audience;
  const fixed = FIXED_AUDIENCE[row.event_type];
  if (fixed) return fixed;
  const key = row.template_key;
  if (key.endsWith("_student")) return "STUDENT";
  if (key.endsWith("_parent")) return "PARENT";
  if (key.endsWith("_warden")) return "WARDEN";
  if (key.endsWith("_admin")) return "ADMIN";
  return null;
}

/** Fixed English titles for legacy rows without `title` (better than the title-cased event type). */
const LEGACY_TITLES: Readonly<Record<string, string>> = {
  FEE_REMINDER: "Fee reminder",
  PAYMENT_RECEIPT: "Payment received",
  PAYMENT_RECEIVED: "Payment received",
  COMPLAINT_SLA_BREACH: "Complaint overdue",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 'YYYY-MM-DD' -> 'DD Mon' (the DB date format used in every trigger body); anything else -> null. */
function dateLabel(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${m[3]} ${month}` : null;
}

function rupees(v: unknown): string | null {
  return typeof v === "number" && Number.isFinite(v)
    ? `₹${(v / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
    : null;
}

/** One-line body for legacy rows without `body`, from the reference numbers they do carry. */
function legacyBody(row: NotificationRow, payload: Record<string, unknown>): string | null {
  switch (row.event_type) {
    case "FEE_REMINDER": {
      const parts = [
        str(payload.invoice_number) && `Invoice ${str(payload.invoice_number)}`,
        rupees(payload.balance_paise),
        dateLabel(payload.due_date) && `due ${dateLabel(payload.due_date)}`,
      ].filter((p): p is string => typeof p === "string" && p.length > 0);
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    case "PAYMENT_RECEIPT": {
      const parts = [
        str(payload.payment_number) && `Receipt ${str(payload.payment_number)}`,
        rupees(payload.amount_paise),
      ].filter((p): p is string => typeof p === "string" && p.length > 0);
      return parts.length > 0 ? parts.join(" · ") : null;
    }
    case "COMPLAINT_SLA_BREACH":
      return str(payload.complaint_number)
        ? `Complaint ${str(payload.complaint_number)} is past its resolution time`
        : null;
    default:
      return null;
  }
}

/** §1.4 data object: ids and codes only, no free text. */
function buildData(
  row: NotificationRow,
  payload: Record<string, unknown>,
): Record<string, string | null> {
  const data: Record<string, string | null> = {
    notification_id: row.notification_id,
    event_type: row.event_type,
    tenant_id: row.tenant_id,
    property_id: row.property_id,
    audience: audienceFor(row, payload),
  };
  for (const key of ENTITY_KEYS) {
    const v = payload[key];
    if (typeof v === "string" && UUID_RE.test(v)) data[key] = v;
  }
  const studentId = payload.student_id;
  data.student_id = typeof studentId === "string" && UUID_RE.test(studentId) ? studentId : null;
  return data;
}

function buildMessages(jobId: string, row: NotificationRow): Outgoing[] {
  const payload = row.payload;
  const title = truncate(
    str(payload.title) ?? LEGACY_TITLES[row.event_type] ?? titleFromEventType(row.event_type),
    TITLE_MAX,
  );
  const body = truncate(str(payload.body) ?? legacyBody(row, payload) ?? "", BODY_MAX);
  const data = buildData(row, payload);
  const channelId = channelFor(row.event_type);
  // Unread IN_APP rows of the recipient in THIS row's tenant (capped at 100): the same number the mobile
  // app sets as its icon badge for the tenant the device is registered for, so the two never disagree.
  const badge = Math.max(0, row.unread_count);
  return (row.tokens ?? []).map((token) => ({
    jobId,
    token,
    message: { to: token, title, body, data, sound: "default", priority: "high", channelId, badge },
  }));
}

function backoffSeconds(attempt: number): number {
  return Math.min(60 * 2 ** Math.max(0, Math.min(attempt, 10)), MAX_BACKOFF_SECONDS);
}

function classifyTicket(ticket: Ticket): Delivery {
  if (ticket.status === "ok") return { kind: "ok" };
  const code = ticket.details?.error ?? "UnknownError";
  if (code === "DeviceNotRegistered") return { kind: "dead_token" };
  // Not the device's fault: retry the job, never count against the token (a bad FCM/APNs credential
  // must not prune every token in the project).
  if (code === "MessageRateExceeded" || code === "InvalidCredentials")
    return { kind: "transient", reason: code };
  return { kind: "rejected", reason: code };
}

/** POSTs one chunk (≤100 messages). Never throws; returns one Delivery per message, in order. */
async function sendChunk(batch: Outgoing[], accessToken: string | null): Promise<Delivery[]> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
    "Content-Type": "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const allTransient = (reason: string): Delivery[] =>
    batch.map(() => ({ kind: "transient", reason }));

  let res: Response;
  try {
    res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(batch.map((o) => o.message)),
      signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
    });
  } catch (e) {
    console.warn("[push-dispatch] Expo request failed", e instanceof Error ? e.name : "error");
    return allTransient("expo_network_error");
  }

  if (!res.ok) {
    // 429 / 5xx are transient by definition; other 4xx (bad access token, malformed request) are retried
    // with the same backoff and end in DEAD_LETTER if they persist, so they are visible in the table.
    await res.body?.cancel();
    console.warn("[push-dispatch] Expo HTTP", res.status);
    if (res.status === 429) {
      const retryAfter = retryAfterSeconds(res.headers.get("retry-after"), 30);
      return batch.map(() => ({ kind: "transient", reason: "expo_http_429", retryAfter }));
    }
    return allTransient(`expo_http_${res.status}`);
  }

  let parsed: z.infer<typeof expoResponseSchema>;
  try {
    const result = expoResponseSchema.safeParse(await res.json());
    if (!result.success || result.data.data.length !== batch.length) {
      console.warn("[push-dispatch] unexpected Expo response shape");
      return allTransient("expo_bad_response");
    }
    parsed = result.data;
  } catch {
    return allTransient("expo_bad_response");
  }
  return parsed.data.map(classifyTicket);
}

async function deleteTokens(admin: SupabaseClient, tokens: string[]): Promise<number> {
  let deleted = 0;
  for (const part of chunk([...new Set(tokens)], 100)) {
    const { error, count } = await admin
      .from("device_push_tokens")
      .delete({ count: "exact" })
      .in("expo_push_token", part);
    if (error) console.error("[push-dispatch] token prune failed", error.message);
    else deleted += count ?? 0;
  }
  return deleted;
}

async function recordTokenFailures(admin: SupabaseClient, tokens: string[]): Promise<number> {
  const unique = [...new Set(tokens)];
  if (unique.length === 0) return 0;
  const { data, error } = await admin.rpc("fn_record_push_token_failures", {
    p_tokens: unique,
    p_prune_after: PRUNE_AFTER_FAILURES,
  });
  if (error) {
    console.error("[push-dispatch] fn_record_push_token_failures failed", error.message);
    return 0;
  }
  return typeof data === "number" ? data : 0;
}

async function finishJobs(admin: SupabaseClient, results: JobResult[]): Promise<void> {
  for (const part of chunk(results, FINISH_CHUNK_SIZE)) {
    const { error } = await admin.rpc("fn_finish_background_jobs", { p_results: part });
    // Unfinished jobs stay PROCESSING and are re-claimed after the lease.
    if (error) console.error("[push-dispatch] fn_finish_background_jobs failed", error.message);
  }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "Use POST.", cors);
  if (!isInternalCaller(req)) return fail(401, "UNAUTHORIZED", "Unauthorized", cors);

  const raw = await readJsonBody(req);
  if (raw === null) return validationFailed("Request body must be JSON.", cors);
  const input = requestSchema.safeParse(raw);
  if (!input.success) return validationFailed("Invalid request.", cors, input.error);

  let admin: SupabaseClient;
  try {
    admin = adminClient();
  } catch (e) {
    console.error("[push-dispatch] client init failed", e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }

  const accessToken = Deno.env.get("EXPO_ACCESS_TOKEN")?.trim() || null;
  if (!accessToken) console.warn("[push-dispatch] EXPO_ACCESS_TOKEN not set; sending without it");

  const startedAt = Date.now();
  const worker = `push-dispatch:${crypto.randomUUID()}`;
  const totals = { claimed: 0, sent: 0, skipped: 0, failed: 0, pruned_tokens: 0, rounds: 0 };

  // Keep claiming while the queue is full and there is time left: a broadcast of a few thousand pushes
  // drains in one cron tick instead of 500 per minute. Bounded by rounds, the loop budget and the send
  // budget; stops as soon as Expo is unavailable (the rest waits for the next tick).
  while (totals.rounds < MAX_ROUNDS) {
    totals.rounds++;
    const round = await runBatch(admin, input.data.limit, accessToken, worker, startedAt);
    if (round === null) {
      if (totals.rounds === 1) return fail(500, "INTERNAL", GENERIC_ERROR, cors);
      break;
    }
    totals.claimed += round.counts.claimed;
    totals.sent += round.counts.sent;
    totals.skipped += round.counts.skipped;
    totals.failed += round.counts.failed;
    totals.pruned_tokens += round.counts.pruned_tokens;
    if (
      round.counts.claimed < input.data.limit ||
      round.expoUnavailable ||
      Date.now() - startedAt > LOOP_BUDGET_MS
    ) {
      break;
    }
  }
  return ok(totals, cors);
});

interface BatchCounts {
  claimed: number;
  sent: number;
  skipped: number;
  failed: number;
  pruned_tokens: number;
}

/**
 * Sends the chunks concurrently (EXPO_CONCURRENCY requests in flight) while keeping the overall rate
 * under EXPO_MAX_PER_SECOND messages per second (Expo's documented project limit is ~600/s). Stops calling
 * Expo once a whole wave fails at the request level (down, 429, 5xx) or the send budget is used up;
 * the remaining messages are reported transient so their jobs are rescheduled.
 */
async function sendAll(
  outgoing: Outgoing[],
  accessToken: string | null,
  startedAt: number,
): Promise<{ deliveries: Array<{ out: Outgoing; delivery: Delivery }>; expoUnavailable: boolean }> {
  const deliveries: Array<{ out: Outgoing; delivery: Delivery }> = [];
  const chunks = chunk(outgoing, EXPO_CHUNK_SIZE);
  let stopReason: string | null = null;
  let stopRetryAfter: number | undefined;
  let expoUnavailable = false;

  for (let i = 0; i < chunks.length; i += EXPO_CONCURRENCY) {
    const wave = chunks.slice(i, i + EXPO_CONCURRENCY);
    if (stopReason === null && Date.now() - startedAt > SEND_BUDGET_MS) {
      stopReason = "send_budget_exhausted";
    }
    const waveStartedAt = Date.now();
    const results: Delivery[][] =
      stopReason !== null
        ? wave.map((batch) =>
            batch.map((): Delivery => ({
              kind: "transient",
              reason: stopReason ?? "skipped",
              retryAfter: stopRetryAfter,
            })),
          )
        : await Promise.all(wave.map((batch) => sendChunk(batch, accessToken)));

    if (stopReason === null) {
      const requestLevel = results.flat();
      if (
        requestLevel.length > 0 &&
        requestLevel.every((d) => d.kind === "transient" && d.reason.startsWith("expo_"))
      ) {
        stopReason = "expo_unavailable";
        expoUnavailable = true;
        const first = requestLevel[0];
        stopRetryAfter = first?.kind === "transient" ? first.retryAfter : undefined;
      }
    }

    wave.forEach((batch, w) => {
      const result = results[w] ?? [];
      batch.forEach((out, j) => {
        deliveries.push({
          out,
          delivery: result[j] ?? { kind: "transient", reason: "expo_missing_ticket" },
        });
      });
    });

    // Pace: a wave of N messages takes at least N / EXPO_MAX_PER_SECOND seconds.
    if (stopReason === null && i + EXPO_CONCURRENCY < chunks.length) {
      const sentInWave = wave.reduce((n, batch) => n + batch.length, 0);
      const minMs = Math.ceil((sentInWave / EXPO_MAX_PER_SECOND) * 1000);
      const elapsed = Date.now() - waveStartedAt;
      if (elapsed < minMs) await new Promise((resolve) => setTimeout(resolve, minMs - elapsed));
    }
  }
  return { deliveries, expoUnavailable };
}

/** One claim -> send -> finish cycle. Null when the claim itself failed. */
async function runBatch(
  admin: SupabaseClient,
  limit: number,
  accessToken: string | null,
  worker: string,
  startedAt: number,
): Promise<{ counts: BatchCounts; expoUnavailable: boolean } | null> {
  const { data: claimedRaw, error: claimError } = await admin.rpc("fn_claim_background_jobs", {
    p_job_type: JOB_TYPE,
    p_limit: limit,
    p_worker: worker,
  });
  if (claimError) {
    console.error("[push-dispatch] claim failed", claimError.message);
    return null;
  }

  const claimedParsed = z.array(jobSchema).safeParse(claimedRaw ?? []);
  if (!claimedParsed.success) {
    console.error("[push-dispatch] unexpected claim shape");
    return null;
  }
  const jobs: Job[] = claimedParsed.data;
  const counts: BatchCounts = {
    claimed: jobs.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    pruned_tokens: 0,
  };
  if (jobs.length === 0) return { counts, expoUnavailable: false };

  const results = new Map<string, JobResult>();
  const finish = (
    job: Job,
    status: JobStatus,
    error: string | null,
    retryAfter: number | null = null,
  ) => {
    results.set(job.id, { id: job.id, status, error, retry_after_seconds: retryAfter });
  };
  let expoUnavailable = false;

  try {
    // 1. Job -> notification id.
    const notificationIdByJob = new Map<string, string>();
    for (const job of jobs) {
      const p = jobPayloadSchema.safeParse(job.payload);
      if (p.success) notificationIdByJob.set(job.id, p.data.notification_id);
      else {
        finish(job, "CANCELLED", "invalid job payload");
        counts.skipped++;
      }
    }

    // 2. Rows, readability, tokens, badge.
    const rowsById = new Map<string, NotificationRow>();
    const ids = [...new Set(notificationIdByJob.values())];
    if (ids.length > 0) {
      const { data: rowsRaw, error: rowsError } = await admin.rpc("fn_push_dispatch_payloads", {
        p_notification_ids: ids,
      });
      if (rowsError) throw new Error(`fn_push_dispatch_payloads: ${rowsError.message}`);
      const rows = z.array(rowSchema).safeParse(rowsRaw ?? []);
      if (!rows.success) throw new Error("fn_push_dispatch_payloads: unexpected shape");
      for (const row of rows.data) rowsById.set(row.notification_id, row);
    }

    // 3. Messages.
    const outgoing: Outgoing[] = [];
    for (const job of jobs) {
      const notificationId = notificationIdByJob.get(job.id);
      if (notificationId === undefined) continue;
      const row = rowsById.get(notificationId);
      let skip: string | null = null;
      if (!row) skip = "skipped: notification dismissed";
      else if (row.is_read) skip = "skipped: already read";
      else if (!row.is_readable) skip = "skipped: not readable by recipient";
      else if ((row.tokens ?? []).length === 0) skip = "skipped: no device tokens";
      if (skip !== null || !row) {
        finish(job, "COMPLETED", skip);
        counts.skipped++;
        continue;
      }
      outgoing.push(...buildMessages(job.id, row));
    }

    // 4. Send.
    const sent = await sendAll(outgoing, accessToken, startedAt);
    const deliveries = sent.deliveries;
    expoUnavailable = sent.expoUnavailable;

    // 5. Tokens.
    const deadTokens: string[] = [];
    const failingTokens: string[] = [];
    for (const { out, delivery } of deliveries) {
      if (delivery.kind === "dead_token") deadTokens.push(out.token);
      else if (delivery.kind === "rejected" && delivery.reason !== "MessageTooBig")
        failingTokens.push(out.token);
    }
    counts.pruned_tokens += await deleteTokens(admin, deadTokens);
    counts.pruned_tokens += await recordTokenFailures(admin, failingTokens);

    // 6. Job outcomes: any accepted ticket completes the job (no duplicate pushes to the devices that got
    //    it); otherwise retry when something transient happened; otherwise every device rejected it.
    const byJob = new Map<string, Delivery[]>();
    for (const { out, delivery } of deliveries) {
      const list = byJob.get(out.jobId) ?? [];
      list.push(delivery);
      byJob.set(out.jobId, list);
    }
    for (const job of jobs) {
      if (results.has(job.id)) continue;
      const list = byJob.get(job.id) ?? [];
      const transient = list.find(
        (d): d is Extract<Delivery, { kind: "transient" }> => d.kind === "transient",
      );
      if (list.some((d) => d.kind === "ok")) {
        finish(job, "COMPLETED", null);
        counts.sent++;
      } else if (transient) {
        const backoff = backoffSeconds(job.attempt_count);
        finish(
          job,
          "FAILED",
          transient.reason,
          transient.retryAfter !== undefined ? Math.max(transient.retryAfter, 1) : backoff,
        );
        counts.failed++;
      } else {
        const reasons = [
          ...new Set(
            list.map((d) =>
              d.kind === "rejected"
                ? d.reason
                : d.kind === "dead_token"
                  ? "DeviceNotRegistered"
                  : "",
            ),
          ),
        ].filter((r) => r.length > 0);
        finish(job, "COMPLETED", `no device accepted: ${reasons.join(", ") || "no tickets"}`);
        counts.failed++;
      }
    }
  } catch (e) {
    // Anything unexpected: every job not yet decided is retried with backoff.
    console.error("[push-dispatch] run failed", e instanceof Error ? e.message : e);
    for (const job of jobs) {
      if (!results.has(job.id)) {
        finish(job, "FAILED", "dispatcher error", backoffSeconds(job.attempt_count));
        counts.failed++;
      }
    }
    expoUnavailable = true;
  }

  await finishJobs(admin, [...results.values()]);
  return { counts, expoUnavailable };
}
