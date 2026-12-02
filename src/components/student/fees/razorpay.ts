interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  /** Called after Checkout reports a completed payment (NOT proof of payment). */
  handler?: () => void;
  modal?: {
    /** Called when the student closes Checkout without completing a payment. */
    ondismiss?: () => void;
  };
}

interface RazorpayInstance {
  open: () => void;
}

type RazorpayConstructor = new (options: RazorpayCheckoutOptions) => RazorpayInstance;

/** Shown under every payment-failure toast. */
export const RAZORPAY_FAILURE_HINT =
  "No money was taken. Please try again in a few minutes, or pay at the hostel office if it keeps failing.";

const CHECKOUT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

/**
 * `window.Razorpay` once checkout.js has loaded. Read as `unknown` and narrowed here
 * rather than through a global `Window` augmentation, so it never clashes with the
 * parent portal's own declaration.
 */
function razorpayCtor(): RazorpayConstructor | undefined {
  const value: unknown = (window as unknown as Record<string, unknown>).Razorpay;
  return typeof value === "function" ? (value as RazorpayConstructor) : undefined;
}

/**
 * Opens Razorpay Checkout for an order created server-side (createRazorpayOrder).
 * checkout.js is loaded on demand. The browser callback is never treated as proof of
 * payment — the invoice only turns paid after the signed razorpay-webhook confirms it.
 * `onClose` fires when Checkout closes (paid or dismissed) so the caller can re-read
 * its RLS-scoped rows; it carries no payment data on purpose.
 */
export async function openRazorpayCheckout(
  order: {
    order_id: string;
    key_id: string;
    amount_paise: number;
    currency: string;
  },
  onClose?: () => void,
): Promise<void> {
  if (!razorpayCtor()) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = CHECKOUT_SRC;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("We couldn't load the payment window. Please try again."));
      document.head.appendChild(s);
    });
  }
  const Razorpay = razorpayCtor();
  if (!Razorpay) throw new Error("We couldn't load the payment window. Please try again.");
  const rzp = new Razorpay({
    key: order.key_id,
    amount: order.amount_paise,
    currency: order.currency,
    order_id: order.order_id,
    name: "Hostylia",
    description: "Hostel fees",
    handler: () => onClose?.(),
    modal: { ondismiss: () => onClose?.() },
  });
  rzp.open();
}
