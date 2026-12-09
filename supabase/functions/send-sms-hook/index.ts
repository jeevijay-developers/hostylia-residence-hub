// Supabase Auth "Send SMS" hook — delivers phone-login OTPs via MSG91 Flow.
// Configured in supabase/config.toml under [auth.hook.send_sms].
//
// Payload (Standard Webhooks signed): { user: { phone }, sms: { otp } }
// Expected response: {} with HTTP 200 on success; { error: { http_code, message } } otherwise.
//
// Secrets:
//   SEND_SMS_HOOK_SECRET — HMAC secret (v1,whsec_…)
//   MSG91_AUTH_KEY       — MSG91 auth key (never VITE_/client)
//   MSG91_TEMPLATE_ID / MSG91_TEMPLATE_AUTH_LOGIN_OTP — Flow id; DLT TE ids stay in MSG91 dashboard
//   MSG91_SENDER_ID      — optional DLT sender (e.g. JEEVJY)
//   MSG91_OTP_VAR        — optional; default "otp" (matches ##otp##)
//   MSG91_OTP_MINUTES    — optional; default "10" (matches ##minutes##)
//   DEV_TEST_PHONES      — optional allowlist when MSG91 unset
//   SMS_ALLOWED_COUNTRY_CODES — optional comma list of calling codes OTPs may go to (default "91").
//                          +91 numbers must be Indian mobiles (91[6-9]XXXXXXXXX); other listed codes
//                          only get a length check. Anything else is refused before MSG91 (SMS pumping).
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — provided by the Edge runtime; used only for the
//                          per-phone check_rate_limit buckets (otp-hook:<last 10 digits>, 5 / 600 s, and
//                          otp-hook-day:<last 10 digits>, 15 / 86400 s)
import { Webhook } from "npm:standardwebhooks@1.0.0";
import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import {
  msg91AuthKey,
  normalizeMsg91Mobile,
  resolveMsg91TemplateId,
  sendMsg91Flow,
} from "../_shared/msg91.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const hookSecret = Deno.env.get("SEND_SMS_HOOK_SECRET");
  if (!hookSecret) {
    return json(
      { error: { http_code: 500, message: "Send SMS hook secret not configured." } },
      500,
    );
  }

  const payload = await req.text();
  const headers = Object.fromEntries(req.headers);

  let event: { user?: { phone?: string }; sms?: { otp?: string } };
  try {
    const wh = new Webhook(hookSecret.replace("v1,whsec_", ""));
    event = wh.verify(payload, headers) as typeof event;
  } catch {
    return json({ error: { http_code: 401, message: "Invalid webhook signature." } }, 401);
  }

  const phone = event.user?.phone;
  const otp = event.sms?.otp;
  if (!phone || !otp) {
    return json(
      { error: { http_code: 400, message: "Missing user.phone or sms.otp in payload." } },
      400,
    );
  }

  // Destination check first (before the limiter and before MSG91): GoTrue accepts any E.164 number,
  // and anyone with the public anon key can call /auth/v1/otp directly, skipping send-phone-otp's
  // +91 check. Only allow-listed countries (default India) ever reach the SMS provider.
  const devBypass = !msg91AuthKey() && devTestPhones().includes(phone);
  if (!devBypass && !isAllowedDestination(phone)) {
    console.warn("[send-sms-hook] refused destination outside SMS_ALLOWED_COUNTRY_CODES");
    return json(
      {
        error: {
          http_code: 400,
          message: "Only Indian mobile numbers are supported.",
        },
      },
      400,
    );
  }

  // B6: per-phone OTP rate limit, enforced here so clients that call supabase.auth.signInWithOtp
  // directly (bypassing the send-phone-otp Edge Function / web sendPhoneOtp) are throttled too.
  // Separate bucket from send-phone-otp's "otp:+91…", so one send counts once in each.
  // Runs after the signature check, so unsigned callers cannot burn a phone's bucket.
  const limitOutcome = await checkOtpHookRateLimit(phone);
  if (limitOutcome === "limited") {
    return json(
      {
        error: {
          http_code: 429,
          message: "Too many OTP requests. Please wait a few minutes and try again.",
        },
      },
      429,
    );
  }

  const AUTH_KEY = msg91AuthKey();
  const TEMPLATE_ID = resolveMsg91TemplateId("auth_login_otp");
  const OTP_VAR = Deno.env.get("MSG91_OTP_VAR")?.trim() || "otp";
  const MINUTES = Deno.env.get("MSG91_OTP_MINUTES")?.trim() || "10";

  if (!AUTH_KEY) {
    if (devBypass) {
      console.log(`[send-sms-hook] DEV BYPASS (allowlisted test phone): phone=${phone} otp=${otp}`);
      return json({}, 200);
    }
    return json(
      {
        error: {
          http_code: 503,
          message: "MSG91 is not configured — add MSG91_AUTH_KEY.",
        },
      },
      503,
    );
  }

  if (!TEMPLATE_ID) {
    return json(
      {
        error: {
          http_code: 503,
          message:
            "MSG91 OTP template is not configured — set MSG91_TEMPLATE_AUTH_LOGIN_OTP or MSG91_TEMPLATE_ID.",
        },
      },
      503,
    );
  }

  const result = await sendMsg91Flow({
    templateId: TEMPLATE_ID,
    mobiles: normalizeMsg91Mobile(phone),
    variables: {
      [OTP_VAR]: otp,
      minutes: MINUTES,
      // Also set MSG91 default OTP var name if custom override is used
      ...(OTP_VAR !== "otp" ? { otp } : {}),
    },
    // GoTrue's hook window is short; answer inside it with a clean error instead of hanging.
    timeoutMs: MSG91_HOOK_TIMEOUT_MS,
  });

  if (!result.ok) {
    // Provider detail stays in the logs: GoTrue can surface this message to the client.
    console.error("[send-sms-hook] MSG91 send failed", result.status ?? "-", result.error);
    return json(
      { error: { http_code: 502, message: "Could not send the OTP. Please try again." } },
      502,
    );
  }

  return json({}, 200);
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const OTP_HOOK_LIMIT = 5;
const OTP_HOOK_WINDOW_SECONDS = 600;
/** Second, longer bucket: caps how often one number can be pumped over a day (real users need a few). */
const OTP_HOOK_DAILY_LIMIT = 15;
const OTP_HOOK_DAILY_WINDOW_SECONDS = 86_400;
const MSG91_HOOK_TIMEOUT_MS = 4_000;

function devTestPhones(): string[] {
  return (Deno.env.get("DEV_TEST_PHONES") || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Calling codes OTPs may be sent to. Default India only. */
function allowedCountryCodes(): string[] {
  const raw = Deno.env.get("SMS_ALLOWED_COUNTRY_CODES")?.trim() || "91";
  const codes = raw
    .split(",")
    .map((c) => c.replace(/\D/g, ""))
    .filter((c) => c.length >= 1 && c.length <= 3);
  return codes.length > 0 ? codes : ["91"];
}

/**
 * +91: exactly an Indian mobile (91 + [6-9] + 9 digits). Other allow-listed codes: code prefix and an
 * E.164-plausible length (8..15 digits in total). GoTrue sends the phone with or without "+".
 */
function isAllowedDestination(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  for (const code of allowedCountryCodes()) {
    if (code === "91") {
      if (/^91[6-9]\d{9}$/.test(digits)) return true;
      continue;
    }
    if (digits.startsWith(code) && digits.length >= 8 && digits.length <= 15) return true;
  }
  return false;
}

/**
 * check_rate_limit('otp-hook:' || <last 10 digits>, 5, 600) and ('otp-hook-day:' || <last 10 digits>,
 * 15, 86400) with the service-role client.
 * Fails OPEN ("error") when the limiter itself is unavailable, so a limiter outage cannot block every
 * login; the send-phone-otp / web sendPhoneOtp limits and GoTrue's own resend window still apply.
 * The bucket is only safe because check_rate_limit is service_role only (QA BWR-2, migration
 * 20261208092500): while anon could call it, anyone could pre-fill another phone's 'otp-hook:' bucket and
 * block every OTP to it. Deploy this hook together with (or after) that migration.
 */
async function checkOtpHookRateLimit(phone: string): Promise<"allowed" | "limited" | "error"> {
  const digits = phone.replace(/\D/g, "");
  const key = digits.length >= 10 ? digits.slice(-10) : digits;
  const url = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!key || !url || !serviceKey) {
    console.error("[send-sms-hook] rate limit skipped: missing phone digits or Supabase env");
    return "error";
  }
  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const buckets: Array<[string, number, number]> = [
      [`otp-hook:${key}`, OTP_HOOK_LIMIT, OTP_HOOK_WINDOW_SECONDS],
      [`otp-hook-day:${key}`, OTP_HOOK_DAILY_LIMIT, OTP_HOOK_DAILY_WINDOW_SECONDS],
    ];
    for (const [bucket, limit, windowSeconds] of buckets) {
      const { data, error } = await admin.rpc("check_rate_limit", {
        p_bucket_key: bucket,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error) {
        console.error("[send-sms-hook] check_rate_limit failed", error.message);
        return "error";
      }
      if (data !== true) return "limited";
    }
    return "allowed";
  } catch (e) {
    console.error("[send-sms-hook] check_rate_limit threw", e instanceof Error ? e.message : e);
    return "error";
  }
}
