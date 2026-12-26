/**
 * The checkout in progress, remembered for this tab (web half of the mobile app's pending-checkout.ts).
 *
 * The browser may leave the page while paying (Easebuzz's hosted page, or a reload behind a UPI app).
 * When the fees screen opens again it reads the entry and checks whether that payment went through.
 * "Review payment" also reads it, to warn before the same invoice is paid a second time.
 * Ids and the amount only; never proof of payment. Every storage failure just means no entry.
 */
import { z } from "zod";

const STORAGE_KEY = "hostylia.pendingCheckout";
/** An older checkout is not worth interrupting anyone for: the fees list already shows the result. */
const RESTORE_WINDOW_MS = 30 * 60_000;
/** How long "Review payment" warns about an unanswered checkout for the same invoice. */
const WARN_WINDOW_MS = 15 * 60_000;

const pendingCheckoutSchema = z.object({
  paymentOrderId: z.string().uuid(),
  invoiceId: z.string().uuid(),
  studentId: z.string().uuid(),
  amountPaise: z.number(),
  startedAt: z.number(),
  /** The payer closed the check without an answer: warn about it, but do not open the check again. */
  isDismissed: z.boolean().default(false),
});
export type PendingCheckout = z.infer<typeof pendingCheckoutSchema>;

/** Entries from before this moment belong to an earlier page load. */
const pageLoadedAt = Date.now();

function read(maxAgeMs: number): PendingCheckout | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = pendingCheckoutSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const age = Date.now() - parsed.data.startedAt;
    return age >= 0 && age < maxAgeMs ? parsed.data : null;
  } catch {
    return null;
  }
}

function write(entry: PendingCheckout | null): void {
  try {
    if (entry) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the check is just not offered after a reload.
  }
}

/** Call right before checkout opens. */
export function rememberCheckout(entry: Omit<PendingCheckout, "isDismissed">): void {
  write({ ...entry, isDismissed: false });
}

/** The outcome of this checkout is known (paid, failed or cancelled). */
export function resolveCheckout(paymentOrderId: string): void {
  if (read(Infinity)?.paymentOrderId === paymentOrderId) write(null);
}

/** The payer closed the check without an answer. */
export function dismissCheckout(paymentOrderId: string): void {
  const entry = read(Infinity);
  if (entry?.paymentOrderId === paymentOrderId) write({ ...entry, isDismissed: true });
}

/** A checkout for this invoice was started a few minutes ago and nobody knows yet whether it was paid. */
export function hasUnansweredCheckout(invoiceId: string): boolean {
  return read(WARN_WINDOW_MS)?.invoiceId === invoiceId;
}

/** This student's checkout that still waits for an answer, if it is recent. */
export function readOpenCheckout(studentId: string): PendingCheckout | null {
  const entry = read(RESTORE_WINDOW_MS);
  return entry && entry.studentId === studentId && !entry.isDismissed ? entry : null;
}

/** Same, but only one that an earlier load of this page left behind. */
export function readInterruptedCheckout(studentId: string): PendingCheckout | null {
  const entry = readOpenCheckout(studentId);
  return entry && entry.startedAt < pageLoadedAt ? entry : null;
}
