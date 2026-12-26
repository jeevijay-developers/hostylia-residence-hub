// Shared Edge Function plumbing for the Mobile v2 contract envelope (V2-BACKEND-CONTRACT.md §0.4):
//   success: 200 { ok: true, ...fields }
//   error:   { ok: false, code: "UPPER_SNAKE_CODE", error: "safe English message", details? }
//
// Identity is ONLY ever taken from the caller's bearer token, verified with auth.getUser(token)
// against GoTrue — never from a request body field.
import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2.112.2";
import type { ZodError } from "npm:zod@3.24.2";

export type Cors = Record<string, string>;

export const GENERIC_ERROR = "Something went wrong. Try again.";
export const SIGN_IN_AGAIN = "Sign in again to continue";

/** Default timeout for outbound provider calls (Easebuzz, MSG91, Twilio, Resend). */
export const PROVIDER_TIMEOUT_MS = 10_000;

/**
 * fetch() with a hard timeout. Deno's fetch has no default timeout, so a stalled provider would hold
 * the worker until the platform wall-clock kill. The signal also bounds reading the body
 * (`await res.json()`). A timeout rejects with a DOMException named "TimeoutError".
 */
export function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  ms: number = PROVIDER_TIMEOUT_MS,
): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
}

/** True for the rejection fetchWithTimeout produces when the timeout fires. */
export function isTimeoutError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
}

/**
 * Seconds to wait from a Retry-After header (delta-seconds or an HTTP date). Falls back to
 * `fallback` when the header is missing or unusable; always between 1 and 3600.
 */
export function retryAfterSeconds(header: string | null, fallback = 60): number {
  let secs = fallback;
  const v = header?.trim();
  if (v) {
    if (/^\d+$/.test(v)) secs = Number(v);
    else {
      const at = Date.parse(v);
      if (Number.isFinite(at)) secs = Math.ceil((at - Date.now()) / 1000);
    }
  }
  return Math.min(Math.max(Math.round(secs), 1), 3600);
}

/**
 * True when a PostgREST RPC error means "this function does not exist yet" (migration not applied):
 * PGRST202 (not in the schema cache) or 42883 (undefined function). Callers fall back to the old path.
 */
export function isMissingRpc(error: { code?: string | null } | null | undefined): boolean {
  return error?.code === "PGRST202" || error?.code === "42883";
}

export function env(name: string): string {
  const v = Deno.env.get(name)?.trim();
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

export function json(body: unknown, status: number, cors: Cors): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

export function ok(fields: Record<string, unknown>, cors: Cors): Response {
  return json({ ok: true, ...fields }, 200, cors);
}

export function fail(
  status: number,
  code: string,
  error: string,
  cors: Cors,
  details?: Record<string, unknown>,
): Response {
  return json({ ok: false, code, error, ...(details ? { details } : {}) }, status, cors);
}

export function validationFailed(message: string, cors: Cors, zodError?: ZodError): Response {
  return fail(400, "VALIDATION_FAILED", message, cors, {
    issues: zodError
      ? zodError.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
      : [],
  });
}

/** Parses the request body as JSON. An empty body is `{}`; malformed JSON is `null`. */
export async function readJsonBody(req: Request): Promise<unknown | null> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const IP_PATTERN = /^[0-9A-Fa-f:.]{2,45}$/;

function asIp(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v && IP_PATTERN.test(v) ? v : null;
}

/**
 * Best-effort client IP for rate-limit buckets and agreement evidence.
 *
 * Order: `cf-connecting-ip` (set, and overwritten on every request, by the Cloudflare edge in front of
 * the Supabase gateway, so a client cannot choose it), then `x-real-ip` (set by the gateway), and only
 * then the FIRST `x-forwarded-for` entry. That last one is client-controlled (a client can send its own
 * x-forwarded-for, and proxies append to it), so it is a fallback only. Values that do not look like an
 * IPv4/IPv6 address are ignored. Never use this as an authorization signal.
 */
export function clientIp(req: Request): string | null {
  const cf = asIp(req.headers.get("cf-connecting-ip"));
  if (cf) return cf;
  const real = asIp(req.headers.get("x-real-ip"));
  if (real) return real;
  return asIp(req.headers.get("x-forwarded-for")?.split(",")[0]);
}

export function bearerToken(req: Request): string | null {
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz.toLowerCase().startsWith("bearer ")) return null;
  const token = authz.slice(7).trim();
  return token || null;
}

/** Service-role client. Server-side only; never return its data unfiltered. */
export function adminClient(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Anon-key client with no session (used for unauthenticated GoTrue calls). */
export function anonClient(): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Anon-key client acting as the caller: RLS, auth.uid() and triggers see the caller. */
export function userClientFor(token: string): SupabaseClient {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface Caller {
  user: User;
  token: string;
  /** Client carrying the caller's JWT. */
  client: SupabaseClient;
}

/** Resolves the caller from the bearer token via GoTrue. Null when missing, expired or invalid. */
export async function getCaller(req: Request): Promise<Caller | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const client = userClientFor(token);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user?.id) return null;
  return { user: data.user, token, client };
}

function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/** pg_cron / function-to-function call: x-hostylia-internal equals INTERNAL_FUNCTION_SECRET. */
export function isInternalCaller(req: Request): boolean {
  const expected = Deno.env.get("INTERNAL_FUNCTION_SECRET") ?? "";
  if (expected.length === 0) return false;
  return constantTimeEqual(req.headers.get("x-hostylia-internal") ?? "", expected);
}

export type RateLimitOutcome = "allowed" | "limited" | "error";

/** public.check_rate_limit through the service-role client. */
export async function checkRateLimit(
  admin: SupabaseClient,
  bucket: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitOutcome> {
  const { data, error } = await admin.rpc("check_rate_limit", {
    p_bucket_key: bucket,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    console.error("[rate-limit] check_rate_limit failed", bucket.split(":")[0], error.message);
    return "error";
  }
  return data === true ? "allowed" : "limited";
}

/** Best-effort send through send-notification (web dispatchNotification parity). Never throws. */
export async function dispatchNotification(
  client: SupabaseClient,
  body: {
    channel: "IN_APP" | "SMS" | "WHATSAPP" | "EMAIL";
    templateKey: string;
    recipient: { userId?: string; phone?: string; email?: string };
    variables?: Record<string, unknown>;
    eventType: string;
    tenantId: string;
    propertyId?: string | null;
    referenceId?: string;
  },
  logTag: string,
): Promise<void> {
  try {
    const internalSecret = Deno.env.get("INTERNAL_FUNCTION_SECRET")?.trim();
    if (!internalSecret) {
      console.warn(`[${logTag}] INTERNAL_FUNCTION_SECRET not set; ${body.templateKey} skipped`);
      return;
    }
    const { error } = await client.functions.invoke("send-notification", {
      body,
      headers: { "x-hostylia-internal": internalSecret },
    });
    if (error) console.warn(`[${logTag}] ${body.templateKey} dispatch failed`, error.message);
  } catch (e) {
    console.warn(
      `[${logTag}] ${body.templateKey} dispatch threw`,
      e instanceof Error ? e.message : e,
    );
  }
}
