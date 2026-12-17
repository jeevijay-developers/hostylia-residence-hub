import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

/**
 * Easebuzz webhook forwarder (Transaction Webhook + Refund Webhook).
 *
 * Easebuzz only calls URLs on the merchant's registered domain, so the dashboard points at
 * https://www.hostylia.com/api/easebuzz/webhook and this route passes the request, byte for byte, to the
 * `easebuzz-webhook` Edge Function, which verifies the reverse hash and records the payment. Nothing is
 * parsed, trusted or stored here; the Edge Function's status code goes back to Easebuzz unchanged, so a
 * 500 there still makes Easebuzz retry.
 */
const FORWARD_TIMEOUT_MS = 25_000;

export const Route = createFileRoute("/api/easebuzz/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const base = process.env.SUPABASE_URL?.trim();
        if (!base) return new Response("Webhook not configured", { status: 503 });
        const body = await request.text();
        try {
          const res = await fetch(`${base.replace(/\/$/, "")}/functions/v1/easebuzz-webhook`, {
            method: "POST",
            headers: {
              "Content-Type":
                request.headers.get("content-type") ?? "application/x-www-form-urlencoded",
            },
            body,
            signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
          });
          return new Response(await res.text(), {
            status: res.status,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        } catch {
          // Easebuzz retries a failed delivery; recording is idempotent on the other side.
          return new Response("error", { status: 502 });
        }
      },
      GET: async () => new Response("Method not allowed", { status: 405 }),
    },
  },
});
