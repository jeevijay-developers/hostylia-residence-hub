import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

/**
 * Easebuzz surl / furl. After the hosted page (or checkout) finishes, Easebuzz POSTs the payer's
 * browser here with the result form.
 *
 * This is NOT proof of payment and records nothing: the hash-verified `easebuzz-webhook` does that.
 * The posted `status` only chooses what the payer sees next, so it is not verified here and no secret
 * is needed on the web server.
 *
 *   POST ?to=web&p=student|parent  → 303 to GET ?result=…   (a GET is safe to reload / bookmark)
 *   GET  ?to=web&p=…&result=…      → 303 to /student/fees or /parent/payments
 *   GET  ?to=app&result=…          → tiny page; the mobile WebView intercepts this URL and closes
 */
type Result = "success" | "pending" | "cancelled" | "failed";

function toResult(status: string | null): Result {
  const s = (status ?? "").trim().toLowerCase();
  if (s === "success") return "success";
  if (s === "pending") return "pending";
  if (s === "usercancelled" || s === "user_cancelled" || s === "dropped") return "cancelled";
  return "failed";
}

function readResult(value: string | null): Result {
  return value === "success" || value === "pending" || value === "cancelled" ? value : "failed";
}

const MESSAGES: Record<Result, string> = {
  success: "Payment submitted. Your invoice updates once the payment is confirmed.",
  pending: "Your payment is pending. The invoice updates once it is confirmed.",
  cancelled: "Payment cancelled. No money was taken.",
  failed: "The payment did not go through. If money was deducted, it shows up once confirmed.",
};

export const Route = createFileRoute("/api/easebuzz/return")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const url = new URL(request.url);
        let status: string | null = null;
        try {
          const form = new URLSearchParams(await request.text());
          status = form.get("status");
        } catch {
          status = null;
        }
        const next = new URL(url.pathname, url.origin);
        next.searchParams.set("to", url.searchParams.get("to") === "app" ? "app" : "web");
        if (url.searchParams.get("p") === "parent") next.searchParams.set("p", "parent");
        next.searchParams.set("result", toResult(status));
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
        return new Response(null, {
          status: 303,
          headers: { Location: new URL(path, url.origin).toString(), "Cache-Control": "no-store" },
        });
      },
    },
  },
});
