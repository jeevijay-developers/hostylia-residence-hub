import { z } from "zod";

/**
 * Gate pass manual verification (GPM1, migration 20261209090300_gate_pass_manual_code.sql).
 *
 * Each time a pass's QR is issued, the database also issues an 8-character manual code in Crockford
 * base32 (no I, L, O, U), shown as XXXX-XXXX. When the QR cannot be scanned, the warden types the pass
 * number and this code instead. The server applies the same normalisation (fn_scan_gate_pass_by_code);
 * this copy only gives the form instant feedback.
 */

/** The 8 symbols after normalisation, without the dash. */
export const MANUAL_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{8}$/;

/** Upper-case, drop spaces and dashes, and fold the look-alikes Crockford allows: O -> 0, I / L -> 1. */
export function normalizeManualCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

/** XXXX-XXXX for display; anything that is not a full code is returned normalised as-is. */
export function formatManualCode(input: string): string {
  const code = normalizeManualCode(input);
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Pass numbers are stored upper-case (GP-YYMM-NNNNN); the lookup is case-insensitive. */
export function normalizePassNumber(input: string): string {
  return input.trim().toUpperCase();
}

/** Warden manual entry: the web form and the scanGatePassByCode server function validator. */
export const gatePassManualScanSchema = z.object({
  pass_number: z
    .string()
    .trim()
    .min(1, "Enter the pass number")
    .max(40, "That pass number is too long")
    .transform(normalizePassNumber),
  code: z
    .string()
    .max(20, "Enter the 8-character code")
    .transform(normalizeManualCode)
    .refine((v) => MANUAL_CODE_PATTERN.test(v), "Enter the 8-character code, e.g. 7K3M-Q9TX"),
  direction: z.enum(["IN", "OUT"]),
  // Optional per-scan key; one is generated per request when absent.
  idempotency_key: z.string().uuid().optional(),
  device_id: z.string().max(100).optional(),
});

export type GatePassManualScanInput = z.input<typeof gatePassManualScanSchema>;
