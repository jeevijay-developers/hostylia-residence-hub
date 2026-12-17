/** What easebuzz-create-order returns for a real (non-simulated) checkout. */
export interface EasebuzzOrder {
  access_key: string;
  key: string;
  env: "test" | "prod";
  pay_url: string;
  txnid: string;
  amount_paise: number;
  currency: string;
  payment_order_id: string;
}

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

/** Shown under every payment-failure toast. */
export const PAYMENT_FAILURE_HINT =
  "No money was taken. Please try again in a few minutes, or pay at the hostel office if it keeps failing.";

/** Easebuzz's checkout script (Easecheckout v2, from Easebuzz's own integration kit). */
const CHECKOUT_SRC =
  "https://ebz-static.s3.ap-south-1.amazonaws.com/easecheckout/v2.0.0/easebuzz-checkout-v2.min.js";

/**
 * `window.EasebuzzCheckout` once the script has loaded, narrowed from `unknown` rather than through a
 * global `Window` augmentation.
 */
function easebuzzCtor(): EasebuzzCheckoutConstructor | undefined {
  const value: unknown = (window as unknown as Record<string, unknown>).EasebuzzCheckout;
  return typeof value === "function" ? (value as EasebuzzCheckoutConstructor) : undefined;
}

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (easebuzzCtor()) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = CHECKOUT_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      scriptPromise = null;
      reject(new Error("We couldn't load the payment window. Please try again."));
    };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

/**
 * Opens Easebuzz checkout for an order created server-side (createPaymentOrder). The checkout's
 * response is never treated as proof of payment — the invoice only turns paid after the hash-verified
 * easebuzz-webhook records it. `onClose` fires when checkout reports back (paid, failed or cancelled) so
 * the caller can re-read its RLS-scoped rows; it carries no payment data on purpose.
 *
 * If the checkout script cannot load, the browser goes to Easebuzz's hosted payment page instead; it
 * returns to /api/easebuzz/return, which brings the payer back to their fees screen.
 */
export async function openEasebuzzCheckout(
  order: EasebuzzOrder,
  onClose?: () => void,
): Promise<void> {
  try {
    await loadScript();
    const Ctor = easebuzzCtor();
    if (!Ctor) throw new Error("checkout unavailable");
    const checkout = new Ctor(order.key, order.env);
    checkout.initiatePayment({
      access_key: order.access_key,
      onResponse: () => onClose?.(),
    });
  } catch {
    window.location.assign(order.pay_url);
  }
}
