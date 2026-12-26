import { z } from "zod";

import { toEasebuzzResult } from "@/lib/easebuzz-result";
import type { EasebuzzOrder } from "@/schemas/finance";

interface EasebuzzCheckoutInstance {
  initiatePayment: (options: {
    access_key: string;
    onResponse: (response: unknown) => void;
    theme?: string;
  }) => void;
}

type EasebuzzCheckoutConstructor = new (
  key: string,
  env: "test" | "prod",
) => EasebuzzCheckoutInstance;

/** Easebuzz's checkout script (Easecheckout v2, from Easebuzz's own integration kit). */
const CHECKOUT_SRC =
  "https://ebz-static.s3.ap-south-1.amazonaws.com/easecheckout/v2.0.0/easebuzz-checkout-v2.min.js";

/** A stalled download must not hold the payer: after this the hosted payment page is used instead. */
const SCRIPT_TIMEOUT_MS = 8_000;

/**
 * `window.EasebuzzCheckout` once the script has loaded, narrowed from `unknown` rather than through a
 * global `Window` augmentation.
 */
function easebuzzCtor(): EasebuzzCheckoutConstructor | undefined {
  const value: unknown = (window as unknown as Record<string, unknown>).EasebuzzCheckout;
  return typeof value === "function" ? (value as EasebuzzCheckoutConstructor) : undefined;
}

let scriptPromise: Promise<boolean> | null = null;

/** Loads the checkout script once. False = not available (failed or too slow); a later call retries. */
export function loadEasebuzzCheckout(): Promise<boolean> {
  if (easebuzzCtor()) return Promise.resolve(true);
  scriptPromise ??= new Promise<boolean>((resolve) => {
    const s = document.createElement("script");
    const finish = (isLoaded: boolean) => {
      window.clearTimeout(timer);
      if (!isLoaded) {
        scriptPromise = null;
        s.remove();
      }
      resolve(isLoaded);
    };
    const timer = window.setTimeout(() => finish(false), SCRIPT_TIMEOUT_MS);
    s.src = CHECKOUT_SRC;
    s.async = true;
    s.onload = () => finish(!!easebuzzCtor());
    s.onerror = () => finish(false);
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/**
 * How the checkout window ended. Never proof of payment.
 * - `submitted`: Easebuzz says paid or pending; wait for the payments row.
 * - `closed`: ended without a readable result, so a UPI app may still complete it; check, do not guess.
 * - `cancelled` / `failed`: Easebuzz's own verdict.
 * - `notOpened`: the checkout could not load, nothing was started.
 */
export type CheckoutOutcome = "submitted" | "closed" | "cancelled" | "failed" | "notOpened";

const responseSchema = z.object({
  error: z.unknown(),
  status: z.string().optional().catch(undefined),
});

function readOutcome(response: unknown): CheckoutOutcome {
  const parsed = responseSchema.safeParse(response);
  if (!parsed.success) return "closed";
  // `{ error: true, message }`. A transaction object has a text `error` field instead.
  if (parsed.data.error === true && !parsed.data.status) return "notOpened";
  const result = toEasebuzzResult(parsed.data.status);
  if (result === "success" || result === "pending") return "submitted";
  return result ?? "closed";
}

/**
 * Opens the Easebuzz checkout window over the page, for an order created server-side
 * (createPaymentOrder), once `loadEasebuzzCheckout` said yes. False = it could not be opened; send the
 * browser to `order.pay_url` instead.
 */
export function openEasebuzzCheckout(
  order: EasebuzzOrder,
  onOutcome: (outcome: CheckoutOutcome) => void,
): boolean {
  const Ctor = easebuzzCtor();
  if (!Ctor) return false;
  // A failed attempt may be followed by a paid one in the same window, never the other way round.
  let isSettled = false;
  try {
    new Ctor(order.key, order.env).initiatePayment({
      access_key: order.access_key,
      onResponse: (response) => {
        if (isSettled) return;
        const outcome = readOutcome(response);
        isSettled = outcome === "submitted" || outcome === "closed";
        onOutcome(outcome);
      },
    });
    return true;
  } catch {
    return false;
  }
}
