/**
 * How to read what Easebuzz's checkout and `easebuzz-create-order` answer. Client-safe and shared by the
 * return route, the checkout helper and the server functions.
 *
 * A result is NEVER proof of payment, and never proof that no money moved either: only a `payments` row
 * written by the hash-verified webhook (or `easebuzz-reconcile`) says the invoice was paid.
 */
import { z } from "zod";

import type { PayErrorCode } from "@/schemas/finance";

/** How checkout ended, as carried by `?result=` (return route) and `?payment=` (fees screens). */
export const easebuzzResultSchema = z.enum(["success", "pending", "cancelled", "failed"]);
export type EasebuzzResult = z.infer<typeof easebuzzResultSchema>;

/** Search params of the two fees screens after the hosted page sent the payer back. */
export const feesReturnSearchSchema = z.object({
  payment: easebuzzResultSchema.optional().catch(undefined),
});

/** Easebuzz's `status` word → result; null when it says nothing definite about how checkout ended. */
export function toEasebuzzResult(status: string | null | undefined): EasebuzzResult | null {
  switch ((status ?? "").trim().toLowerCase()) {
    case "success":
      return "success";
    case "pending":
      return "pending";
    case "usercancelled":
    case "user_cancelled":
    case "cancelled":
    case "dropped":
      return "cancelled";
    case "failure":
    case "failed":
    case "bounced":
      return "failed";
    default:
      return null;
  }
}

/**
 * `easebuzz-create-order` status + message → code (same list and rules as the mobile app's
 * `payErrorCode`). A 409 is not always "paid", so an unknown one stays "generic".
 */
export function payErrorCode(status: number | null, message: string): PayErrorCode {
  if (status === 403) return /kyc/i.test(message) ? "kyc" : "forbidden";
  if (status === 404) return "notFound";
  if (status === 429) return "rateLimited";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  if (status === 400 && /already paid/i.test(message)) return "paid";
  if (status === 422 && /mobile number/i.test(message)) return "phone";
  if (status === 409) {
    if (/not allowed with live/i.test(message)) return "unavailable";
    if (/already has a simulated payment/i.test(message)) return "paid";
    if (/no longer be paid/i.test(message)) return "notPayable";
    if (/being confirmed/i.test(message)) return "confirming";
  }
  return "generic";
}
