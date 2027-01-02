// B6 (Mobile v2 backend contract): send-phone-otp.
//
// POST { phone }  ->  200 { ok: true }
//                 ->  { ok: false, code, error } with:
//                     400 VALIDATION_FAILED, 409 PHONE_REGISTERED_OTHER_FORMAT, 429 RATE_LIMITED,
//                     502 OTP_SEND_FAILED, 503 OTP_UNAVAILABLE, 500 INTERNAL
//
// Ports web sendPhoneOtp (src/lib/auth-otp.functions.ts), login intent only (no in-app signup, V6).
// Keep both in step:
//   * phone: the web indianMobileSchema rule, normalized to "+91XXXXXXXXXX" (web normalizeIndianPhone);
//   * rate limits (service role): otp-ip:{ip} 30/600 s and otp:{phone} 5/600 s. They run BEFORE
//     phone_registration_state so the registration lookup cannot be used as an unthrottled oracle;
//   * fn_prepare_phone_login: a number on the record of an existing login is put on that login first;
//   * phone_registration_state: auth_variant / profile_only -> 409 (signInWithOtp would otherwise
//     silently create a second account for a number held in another format);
//   * signInWithOtp with an anon client (default shouldCreateUser, same as web). GoTrue then calls
//     send-sms-hook, which delivers through MSG91 and enforces its own per-phone limit (otp-hook:…),
//     so clients that call signInWithOtp directly are throttled too.
// Web's dev-only test-parent bypass (isDevTestParentPhone) is intentionally not ported.
//
// verify_jwt = false (called before login): [functions.send-phone-otp] in supabase/config.toml.
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  anonClient,
  checkRateLimit,
  clientIp,
  fail,
  GENERIC_ERROR,
  ok,
  readJsonBody,
  validationFailed,
} from "../_shared/http.ts";

const OTP_LIMIT = 5;
const OTP_IP_LIMIT = 30;
const OTP_WINDOW_SECONDS = 600;

const ALREADY_REGISTERED_MESSAGE =
  "This phone number is already registered. Please log in with your existing account.";
const RATE_LIMITED_MESSAGE = "Too many OTP requests. Please wait a few minutes and try again.";
const UNAVAILABLE_MESSAGE = "Could not verify this phone number right now. Please try again.";

/** Web indianMobileSchema, then normalized to "+91XXXXXXXXXX". */
const requestSchema = z.object({
  phone: z
    .string()
    .trim()
    .regex(/^(?:\+?91)?[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number")
    .transform((v) => `+91${v.slice(-10)}`),
});

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "Use POST", cors);

  try {
    const raw = await readJsonBody(req);
    if (raw === null) return validationFailed("Request body must be JSON", cors);
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return validationFailed("Enter a valid 10-digit Indian mobile number", cors, parsed.error);
    }
    const phone = parsed.data.phone;
    const admin = adminClient();

    // Per-IP bucket only when the platform gave us an address; a shared "unknown" bucket would
    // throttle every caller together.
    const ip = clientIp(req);
    if (ip) {
      const ipLimit = await checkRateLimit(admin, `otp-ip:${ip}`, OTP_IP_LIMIT, OTP_WINDOW_SECONDS);
      if (ipLimit === "error") return fail(503, "OTP_UNAVAILABLE", UNAVAILABLE_MESSAGE, cors);
      if (ipLimit === "limited") return fail(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE, cors);
    }
    const phoneLimit = await checkRateLimit(admin, `otp:${phone}`, OTP_LIMIT, OTP_WINDOW_SECONDS);
    if (phoneLimit === "error") return fail(503, "OTP_UNAVAILABLE", UNAVAILABLE_MESSAGE, cors);
    if (phoneLimit === "limited") return fail(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE, cors);

    // Put the number on the login that owns its student / parent / staff record, so the code opens that
    // account instead of a new empty one. A failure must not stop the sign-in: the check below still runs.
    const { error: prepareErr } = await admin.rpc("fn_prepare_phone_login", { p_phone: phone });
    if (prepareErr) {
      console.error("[send-phone-otp] fn_prepare_phone_login failed", prepareErr.message);
    }

    const { data: state, error: stateErr } = await admin.rpc("phone_registration_state", {
      p_phone: phone,
    });
    if (stateErr) {
      console.error("[send-phone-otp] phone_registration_state failed", stateErr.message);
      return fail(503, "OTP_UNAVAILABLE", UNAVAILABLE_MESSAGE, cors);
    }
    if (state === "auth_variant" || state === "profile_only") {
      return fail(409, "PHONE_REGISTERED_OTHER_FORMAT", ALREADY_REGISTERED_MESSAGE, cors);
    }

    const { error } = await anonClient().auth.signInWithOtp({ phone });
    if (error) {
      // GoTrue's own resend window, or send-sms-hook's per-phone limit.
      if (error.status === 429 || /too many|only request this after/i.test(error.message)) {
        // Keep GoTrue's "you can only request this after N seconds" text; it is the more precise one.
        const message = /only request this after/i.test(error.message)
          ? error.message
          : RATE_LIMITED_MESSAGE;
        return fail(429, "RATE_LIMITED", message, cors);
      }
      console.warn("[send-phone-otp] signInWithOtp failed", error.status, error.message);
      return fail(
        502,
        "OTP_SEND_FAILED",
        error.message || "Could not send the OTP. Try again.",
        cors,
      );
    }

    return ok({}, cors);
  } catch (e) {
    console.error("[send-phone-otp] unhandled", e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
});
