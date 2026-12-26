import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

import { easebuzzResultSchema, toEasebuzzResult, type EasebuzzResult } from "@/lib/easebuzz-result";

/**
 * Easebuzz surl / furl. After the hosted page (or checkout) finishes, Easebuzz POSTs the payer's
 * browser here with the result form.
 *
 * This is NOT proof of payment and records nothing: the hash-verified `easebuzz-webhook` does that.
 * The posted `status` only chooses what the payer sees next, so it is not verified here and no secret
 * is needed on the web server. The same signed form is also passed to that function, unread, in case
 * Easebuzz's own webhook call is lost (recording is idempotent, and a bad hash is refused there).
 *
 *   POST ?to=web&p=student|parent  → 303 to GET ?result=…   (a GET is safe to reload / bookmark)
 *   GET  ?to=web&p=…&result=…      → 303 to /student/fees or /parent/payments with ?payment=<result>
 *   GET  ?to=app&result=…          → tiny page; the mobile WebView intercepts this URL and closes
 */

/** The payer waits on a blank page while this runs, so it is best effort and short. */
const FORWARD_TIMEOUT_MS = 3_000;

/** Passes the raw signed form to the webhook function, like ./webhook.ts. Never throws. */
async function forwardToWebhook(body: string, contentType: string | null): Promise<void> {
  const base = process.env.SUPABASE_URL?.trim();
  if (!base) return;
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/functions/v1/easebuzz-webhook`, {
      method: "POST",
      headers: { "Content-Type": contentType ?? "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    if (!res.ok) console.warn("[easebuzz-return] webhook forward answered", res.status);
  } catch {
    // Easebuzz's own webhook or easebuzz-reconcile records the payment instead.
    console.warn("[easebuzz-return] webhook forward failed");
  }
}

/** An unreadable result is "pending": the outcome is unknown, so the payer's screen checks for it. */
function readResult(value: string | null): EasebuzzResult {
  const parsed = easebuzzResultSchema.safeParse(value);
  return parsed.success ? parsed.data : "pending";
}

const MESSAGES: Record<EasebuzzResult, string> = {
  success: "Payment submitted. Your invoice updates once the payment is confirmed.",
  pending: "Your payment is pending. The invoice updates once it is confirmed.",
  cancelled:
    "You cancelled this payment. If your UPI app still completes it, it shows up once confirmed.",
  failed: "The payment did not go through. If money was deducted, it shows up once confirmed.",
};

export const Route = createFileRoute("/api/easebuzz/return")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const url = new URL(request.url);
        let status: string | null = null;
        try {
          const body = await request.text();
          const form = new URLSearchParams(body);
          status = form.get("status");
          if (form.get("txnid") && form.get("hash")) {
            await forwardToWebhook(body, request.headers.get("content-type"));
          }
        } catch {
          status = null;
        }
        const next = new URL(url.pathname, url.origin);
        next.searchParams.set("to", url.searchParams.get("to") === "app" ? "app" : "web");
        if (url.searchParams.get("p") === "parent") next.searchParams.set("p", "parent");
        next.searchParams.set("result", toEasebuzzResult(status) ?? "pending");
        return new Response(null, { status: 303, headers: { Location: next.toString() } });
      },
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const result = readResult(url.searchParams.get("result"));
        if (url.searchParams.get("to") === "app") {
          const html = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Hostylia</title></head><body style="font-family:system-ui;padding:24px"><p>${MESSAGES[result]}</p><p>You can return to the Hostylia app.</p></body></html>`;
          return new Response(html, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        const path = url.searchParams.get("p") === "parent" ? "/parent/payments" : "/student/fees";
        const next = new URL(path, url.origin);
        next.searchParams.set("payment", result);
        return new Response(null, {
          status: 303,
          headers: { Location: next.toString(), "Cache-Control": "no-store" },
        });
      },
    },
  },
});
