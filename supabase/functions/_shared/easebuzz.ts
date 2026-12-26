/**
 * Easebuzz payment gateway helpers for Edge Functions (no Supabase APIs, so it stays testable).
 *
 * Secrets (Edge only — never VITE_ / client):
 *   EASEBUZZ_ENV              "test" (default) or "prod". Anything but "prod" is test, so a missing
 *                             value can never move real money.
 *   EASEBUZZ_TEST_KEY / EASEBUZZ_TEST_SALT_KEY        test merchant key + salt
 *   EASEBUZZ_PRODUCTION_KEY / EASEBUZZ_PROD_SALT_KEY  live merchant key + salt
 *   EASEBUZZ_RETURN_URL       optional; surl/furl base. Default https://www.hostylia.com/api/easebuzz/return
 *                             (must be on the domain registered with Easebuzz).
 *
 * Verified against Easebuzz's own sample kits (github.com/easebuzz: NodeJS / PHP kits and the
 * WooCommerce plugin's easepay-lib.php + update_webhook.php):
 *   - initiateLink: POST form to {pay}/payment/initiateLink → { status: 1, data: <access_key> }
 *   - forward hash: sha512(key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt)
 *   - reverse hash (redirect response AND transaction webhook):
 *       sha512(salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key), fields as posted
 *   - hosted page: {pay}/pay/<access_key>
 *   - refund v2: POST form {dashboard}/transaction/v2/refund, hash key|merchant_refund_id|easebuzz_id|refund_amount|salt
 *   - refund status: POST {dashboard}/refund/v1/retrieve, hash key|easebuzz_id|salt
 * Seen in the Easebuzz sandbox (2026-12-26): transaction status, POST form
 *   {dashboard}/transaction/v2.1/retrieve, hash key|txnid|salt. Unknown txnid → {"status":false,"msg":
 *   "Transaction not found."}; known → {"status":true,"msg":[{txnid, key, easepayid, amount:"10.0", status, …}]}.
 *   Status "preinitiated" = checkout created or opened, nothing paid. The words after an attempt (success,
 *   failure, userCancelled, dropped, pending, bounced, initiated) come from Easebuzz's kits.
 * NOT verified (docs.easebuzz.in refuses automated reads): the refund API / refund status response
 * JSON shape and refund status words. Parsing below is deliberately tolerant, and anything it does
 * not recognise is treated as "pending" (never completed, never failed).
 */

export type EasebuzzEnv = "test" | "prod";

export interface EasebuzzConfig {
  env: EasebuzzEnv;
  key: string;
  salt: string;
  payBase: string;
  dashboardBase: string;
}

export const EASEBUZZ_TIMEOUT_MS = 15_000;

/** Reads the active environment's credentials; null when they are not set. */
export function easebuzzConfig(): EasebuzzConfig | null {
  const env: EasebuzzEnv =
    Deno.env.get("EASEBUZZ_ENV")?.trim().toLowerCase() === "prod" ? "prod" : "test";
  const key = (
    env === "prod" ? Deno.env.get("EASEBUZZ_PRODUCTION_KEY") : Deno.env.get("EASEBUZZ_TEST_KEY")
  )?.trim();
  const salt = (
    env === "prod" ? Deno.env.get("EASEBUZZ_PROD_SALT_KEY") : Deno.env.get("EASEBUZZ_TEST_SALT_KEY")
  )?.trim();
  if (!key || !salt) return null;
  return {
    env,
    key,
    salt,
    payBase: env === "prod" ? "https://pay.easebuzz.in" : "https://testpay.easebuzz.in",
    dashboardBase:
      env === "prod" ? "https://dashboard.easebuzz.in" : "https://testdashboard.easebuzz.in",
  };
}

export function missingConfigMessage(): string {
  const prod = Deno.env.get("EASEBUZZ_ENV")?.trim().toLowerCase() === "prod";
  return prod
    ? "Easebuzz is not configured — set EASEBUZZ_PRODUCTION_KEY and EASEBUZZ_PROD_SALT_KEY."
    : "Easebuzz is not configured — set EASEBUZZ_TEST_KEY and EASEBUZZ_TEST_SALT_KEY.";
}

export function returnUrlBase(): string {
  return (
    Deno.env.get("EASEBUZZ_RETURN_URL")?.trim() || "https://www.hostylia.com/api/easebuzz/return"
  );
}

export async function sha512Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time-ish comparison of two hex strings (case-insensitive). */
export function safeEqualHex(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

const UDF_KEYS = ["udf1", "udf2", "udf3", "udf4", "udf5", "udf6", "udf7", "udf8", "udf9", "udf10"];

/** sha512(key|txnid|amount|productinfo|firstname|email|udf1..udf10|salt). */
export function forwardHash(params: Record<string, string>, salt: string): Promise<string> {
  const seq = ["key", "txnid", "amount", "productinfo", "firstname", "email", ...UDF_KEYS];
  return sha512Hex([...seq.map((k) => params[k] ?? ""), salt].join("|"));
}

/** sha512(salt|status|udf10..udf1|email|firstname|productinfo|amount|txnid|key), values as posted. */
export function reverseHash(params: Record<string, string>, salt: string): Promise<string> {
  const seq = [
    ...[...UDF_KEYS].reverse(),
    "email",
    "firstname",
    "productinfo",
    "amount",
    "txnid",
    "key",
  ];
  return sha512Hex([salt, params.status ?? "", ...seq.map((k) => params[k] ?? "")].join("|"));
}

export async function verifyReverseHash(
  params: Record<string, string>,
  salt: string,
): Promise<boolean> {
  const posted = params.hash ?? "";
  if (!posted) return false;
  return safeEqualHex(await reverseHash(params, salt), posted);
}

/** 12345 paise → "123.45" (Easebuzz wants rupees with a decimal point). */
export function paiseToRupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const frac = String(paise % 100).padStart(2, "0");
  return `${whole}.${frac}`;
}

/** "123.45" / "123.4" / "123" / 123.45 → paise, or null when not a plain non-negative amount. */
export function rupeesToPaise(value: unknown): number | null {
  const s =
    typeof value === "number" ? value.toFixed(2) : typeof value === "string" ? value.trim() : "";
  const m = /^(\d+)(?:\.(\d{1,2})\d*)?$/.exec(s);
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Easebuzz `mode` (UPI, CC, DC, NB, MW, EMI, …) → payments.mode. */
export function paymentModeFromEasebuzz(mode: string | null | undefined): string {
  const m = (mode ?? "").trim().toUpperCase();
  if (m === "UPI") return "UPI";
  if (m === "CC" || m === "DC" || m === "CARD" || m.includes("CARD")) return "CARD";
  if (m === "NB" || m === "NETBANKING") return "NETBANKING";
  return "OTHER";
}

/** Merchant transaction id: Easebuzz allows letters / digits; 20 chars, unique per attempt. */
export function newTxnId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return (
    "HY" +
    Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("") +
    Date.now().toString(36).toUpperCase().slice(-6)
  );
}

/** Parses an x-www-form-urlencoded body, or JSON when it looks like JSON. Values become strings. */
export function parseGatewayBody(raw: string, contentType: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  const trimmed = raw.trim();
  if ((contentType ?? "").includes("json") || trimmed.startsWith("{")) {
    try {
      const obj: unknown = JSON.parse(trimmed);
      if (typeof obj === "object" && obj !== null) {
        const lists: unknown[][] = [];
        const flat = (o: object, into: Record<string, string>) => {
          for (const [k, v] of Object.entries(o)) {
            if (v === null || v === undefined) continue;
            if (Array.isArray(v)) lists.push(v);
            else if (typeof v === "object") flat(v, into);
            else into[k] = String(v);
          }
        };
        if (Array.isArray(obj)) lists.push(obj);
        else flat(obj, out);
        // The first object of each list (a refund notification may carry only `refunds: [{…}]`). It fills
        // gaps and never replaces a field the body itself has.
        for (const list of lists.slice(0, 5)) {
          const first = list.find((v) => typeof v === "object" && v !== null && !Array.isArray(v));
          if (typeof first !== "object" || first === null) continue;
          const extra: Record<string, string> = {};
          flat(first, extra);
          for (const [k, v] of Object.entries(extra)) if (!(k in out)) out[k] = v;
        }
        return out;
      }
    } catch {
      // fall through to form parsing
    }
  }
  for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
  return out;
}

export async function postForm(
  url: string,
  body: Record<string, string>,
  timeoutMs = EASEBUZZ_TIMEOUT_MS,
): Promise<{ status: number; json: unknown } | { error: string; timedOut: boolean }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, json };
  } catch (e) {
    const timedOut =
      e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    return { error: e instanceof Error ? e.message : "network error", timedOut };
  }
}

export interface InitiateInput {
  txnid: string;
  amountPaise: number;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  surl: string;
  furl: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
}

export type InitiateResult =
  { ok: true; accessKey: string } | { ok: false; message: string; timedOut?: boolean };

/** initiateLink → access key for the hosted page / checkout.js. */
export async function initiatePayment(
  cfg: EasebuzzConfig,
  input: InitiateInput,
): Promise<InitiateResult> {
  const params: Record<string, string> = {
    key: cfg.key,
    txnid: input.txnid,
    amount: paiseToRupees(input.amountPaise),
    productinfo: input.productinfo,
    firstname: input.firstname,
    email: input.email,
    phone: input.phone,
    surl: input.surl,
    furl: input.furl,
    udf1: input.udf1 ?? "",
    udf2: input.udf2 ?? "",
    udf3: input.udf3 ?? "",
    udf4: "",
    udf5: "",
    udf6: "",
    udf7: "",
    udf8: "",
    udf9: "",
    udf10: "",
  };
  params.hash = await forwardHash(params, cfg.salt);
  const r = await postForm(`${cfg.payBase}/payment/initiateLink`, params);
  if ("error" in r) return { ok: false, message: r.error, timedOut: r.timedOut };
  const j = (r.json ?? {}) as { status?: unknown; data?: unknown; error_desc?: unknown };
  if (Number(j.status) === 1 && typeof j.data === "string" && j.data.length > 0) {
    return { ok: true, accessKey: j.data };
  }
  const message =
    typeof j.error_desc === "string"
      ? j.error_desc
      : typeof j.data === "string"
        ? j.data
        : `gateway HTTP ${r.status}`;
  return { ok: false, message };
}

/** What a transaction status word means for us. */
export type TransactionState =
  /** The money was taken. */
  | "success"
  /** A definite failure or cancellation. */
  | "failed"
  /** Checkout created, opened or abandoned: nothing is known to be paid, nothing is in flight. */
  | "open"
  /** Handed to the bank; becomes success, failure or dropped. */
  | "initiated"
  /** The bank has not decided yet. Unknown words are treated like this too. */
  | "pending";

export function transactionState(status: string | null | undefined): TransactionState {
  const s = (status ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  if (s === "success") return "success";
  if (["failure", "failed", "usercancelled", "usercanceled", "cancelled", "canceled"].includes(s)) {
    return "failed";
  }
  if (["preinitiated", "dropped", "bounced"].includes(s)) return "open";
  if (s === "initiated") return "initiated";
  return "pending";
}

export type RetrieveResult =
  | { kind: "found"; fields: Record<string, string> }
  | { kind: "not_found" }
  // Timeout, HTTP error or an answer we do not understand: no information, ask again later.
  | { kind: "unavailable"; message: string };

/**
 * Reads the answer of transaction/v2.1/retrieve for one txnid. Only an entry with our txnid AND our
 * merchant key counts. If the gateway lists several attempts, a success wins, then one still in flight.
 */
export function parseRetrieveResponse(json: unknown, txnid: string, key: string): RetrieveResult {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { kind: "unavailable", message: "unexpected answer" };
  }
  const o = json as Record<string, unknown>;
  const msg = o.msg ?? o.data;
  if (typeof msg === "string") {
    return /not\s+found/i.test(msg)
      ? { kind: "not_found" }
      : { kind: "unavailable", message: msg.slice(0, 200) };
  }
  const entries: Record<string, string>[] = [];
  for (const item of Array.isArray(msg) ? msg : [msg]) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(item)) {
      if (["string", "number", "boolean"].includes(typeof v)) fields[k] = String(v);
    }
    if (fields.txnid === txnid && fields.key === key) entries.push(fields);
  }
  const rank: TransactionState[] = ["success", "pending", "initiated", "open", "failed"];
  entries.sort(
    (a, b) => rank.indexOf(transactionState(a.status)) - rank.indexOf(transactionState(b.status)),
  );
  const best = entries[0];
  return best
    ? { kind: "found", fields: best }
    : { kind: "unavailable", message: "no entry with our txnid and merchant key" };
}

/** Server-to-server status of one of our transactions. */
export async function retrieveTransaction(
  cfg: EasebuzzConfig,
  txnid: string,
  timeoutMs = EASEBUZZ_TIMEOUT_MS,
): Promise<RetrieveResult> {
  const hash = await sha512Hex(`${cfg.key}|${txnid}|${cfg.salt}`);
  const r = await postForm(
    `${cfg.dashboardBase}/transaction/v2.1/retrieve`,
    { key: cfg.key, txnid, hash },
    timeoutMs,
  );
  if ("error" in r) return { kind: "unavailable", message: r.error };
  if (r.status !== 200) return { kind: "unavailable", message: `gateway HTTP ${r.status}` };
  return parseRetrieveResponse(r.json, txnid, cfg.key);
}

/**
 * Reverse hash of a status API entry. The API answers over TLS to our own signed request, so the hash is a
 * second check: "absent" is accepted, "mismatch" never is. The API writes the amount as "10.0" where the
 * webhook writes "10.00", so the same amount in the two-decimal form is accepted as well.
 */
export async function checkEntryHash(
  fields: Record<string, string>,
  salt: string,
): Promise<"ok" | "absent" | "mismatch"> {
  if (!fields.hash?.trim()) return "absent";
  if (await verifyReverseHash(fields, salt)) return "ok";
  const paise = rupeesToPaise(fields.amount);
  if (paise === null) return "mismatch";
  const twoDecimals = { ...fields, amount: paiseToRupees(paise) };
  return (await verifyReverseHash(twoDecimals, salt)) ? "ok" : "mismatch";
}

/** Phone for initiateLink: 10-digit Indian mobile from whatever the profile holds. */
export function normalizePhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  const ten = digits.length > 10 ? digits.slice(-10) : digits;
  return /^[6-9]\d{9}$/.test(ten) ? ten : null;
}

/** Easebuzz rejects odd characters in firstname / productinfo; keep letters, digits, space, . - */
export function cleanText(raw: string | null | undefined, fallback: string, max = 60): string {
  const s = (raw ?? "")
    .replace(/[^A-Za-z0-9 .-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return s || fallback;
}
