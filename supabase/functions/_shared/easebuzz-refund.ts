// Easebuzz refund helpers. Used by easebuzz-refund (process / sync) and easebuzz-webhook (refund
// notifications only trigger a re-read from the API; the webhook body itself is never trusted).
//
// Our refund ↔ gateway refund link: merchant_refund_id = "<refund uuid hex>A<attempt>". Every attempt has
// its own id (Easebuzz refuses a reused merchant_refund_id), and the shared prefix lets us find a refund
// we created but never saw the answer for (timeout) before creating another one.
//
// The refund response / status JSON is not documented publicly (see _shared/easebuzz.ts). The parser
// accepts the shapes seen in Easebuzz's kits and their common variants; a status word it does not know
// maps to "pending", so an unexpected answer can leave a refund PROCESSING but never complete or fail it.
import {
  type EasebuzzConfig,
  paiseToRupees,
  postForm,
  rupeesToPaise,
  sha512Hex,
} from "./easebuzz.ts";

export type GatewayVerdict = "pending" | "processed" | "failed";

export interface GatewayRefund {
  /**
   * Stored as refunds.provider_refund_ref: our merchant_refund_id when the gateway echoes it (stable
   * from the first answer on), else the Easebuzz refund id.
   */
  id: string;
  gatewayRefundId: string | null;
  merchantRefundId: string | null;
  status: string;
  amountPaise: number | null;
}

export type GatewayResult =
  | { ok: true; refund: GatewayRefund }
  // The gateway answered and refused: definitive, safe to mark the attempt failed.
  | { ok: false; kind: "rejected"; message: string }
  // No usable answer: the refund MAY exist at the gateway; leave it PROCESSING and re-check.
  | { ok: false; kind: "unknown"; message: string };

export function merchantRefundPrefix(refundId: string): string {
  return refundId.replace(/-/g, "").toUpperCase();
}

export function merchantRefundId(refundId: string, attempt: number): string {
  return `${merchantRefundPrefix(refundId)}A${Math.max(1, attempt)}`;
}

/** Easebuzz refund status word → our verdict. Unknown words stay pending. */
export function mapGatewayStatus(status: string): GatewayVerdict {
  const s = status.trim().toLowerCase();
  if (["refunded", "processed", "success", "successful", "completed", "settled"].includes(s)) {
    return "processed";
  }
  if (
    ["failed", "failure", "cancelled", "canceled", "rejected", "reverted", "declined"].includes(s)
  ) {
    return "failed";
  }
  return "pending";
}

function str(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

function toRefund(o: Record<string, unknown>): GatewayRefund | null {
  const merchant = str(o.merchant_refund_id);
  const gatewayId = str(o.refund_id) ?? str(o.easebuzz_refund_id);
  const id = merchant ?? gatewayId;
  if (!id) return null;
  return {
    id,
    gatewayRefundId: gatewayId,
    merchantRefundId: merchant,
    status:
      str(o.refund_status) ??
      str(o.status_text) ??
      (typeof o.status === "string" ? o.status : null) ??
      "",
    amountPaise: rupeesToPaise(o.refund_amount ?? o.amount ?? null),
  };
}

/** Every refund object in a status response, wherever Easebuzz nests them. */
export function extractRefunds(json: unknown): GatewayRefund[] {
  const out: GatewayRefund[] = [];
  const visit = (node: unknown, depth: number) => {
    if (depth > 4 || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const o = node as Record<string, unknown>;
    if ("refund_id" in o || "merchant_refund_id" in o) {
      const r = toRefund(o);
      if (r) out.push(r);
    }
    for (const key of ["refunds", "data", "msg", "refund_details", "refund"]) {
      if (key in o) visit(o[key], depth + 1);
    }
  };
  visit(json, 0);
  return out;
}

function errorText(json: unknown, fallback: string): string {
  const o = (json ?? {}) as Record<string, unknown>;
  return (
    str(o.reason) ?? str(o.error_desc) ?? str(o.message) ?? str(o.msg) ?? str(o.error) ?? fallback
  );
}

/** All gateway refunds of one payment (by Easebuzz transaction id). */
export async function listGatewayRefunds(
  cfg: EasebuzzConfig,
  easebuzzId: string,
): Promise<{ ok: true; refunds: GatewayRefund[] } | { ok: false; message: string }> {
  const hash = await sha512Hex(`${cfg.key}|${easebuzzId}|${cfg.salt}`);
  const r = await postForm(`${cfg.dashboardBase}/refund/v1/retrieve`, {
    key: cfg.key,
    easebuzz_id: easebuzzId,
    hash,
  });
  if ("error" in r) return { ok: false, message: r.error };
  if (r.status !== 200 || r.json === null) {
    return { ok: false, message: errorText(r.json, `gateway HTTP ${r.status}`) };
  }
  return { ok: true, refunds: extractRefunds(r.json) };
}

/** Our refund (any attempt) at the gateway, preferring one that has not failed. */
function findOurs(refunds: GatewayRefund[], refundId: string, providerRef: string | null) {
  const prefix = merchantRefundPrefix(refundId);
  const mine = refunds.filter(
    (r) =>
      (providerRef && (r.id === providerRef || r.gatewayRefundId === providerRef)) ||
      (r.merchantRefundId ?? "").toUpperCase().startsWith(prefix),
  );
  return mine.find((r) => mapGatewayStatus(r.status) !== "failed") ?? mine[0] ?? null;
}

/** Re-read one of our refunds (sync / webhook nudge). */
export async function fetchGatewayRefund(
  cfg: EasebuzzConfig,
  input: { easebuzzId: string; refundId: string; providerRef: string | null },
): Promise<GatewayResult> {
  const list = await listGatewayRefunds(cfg, input.easebuzzId);
  if (!list.ok) return { ok: false, kind: "unknown", message: list.message };
  const found = findOurs(list.refunds, input.refundId, input.providerRef);
  if (!found)
    return { ok: false, kind: "unknown", message: "Refund not visible at the gateway yet" };
  return { ok: true, refund: found };
}

/**
 * Create the gateway refund for one of OUR refunds — or return the live one that already exists
 * (covers "created but we never saw the answer"). A failed earlier attempt is ignored.
 */
export async function createOrFindGatewayRefund(
  cfg: EasebuzzConfig,
  input: { easebuzzId: string; amountPaise: number; refundId: string; attempt: number },
): Promise<GatewayResult> {
  const list = await listGatewayRefunds(cfg, input.easebuzzId);
  if (!list.ok) return { ok: false, kind: "unknown", message: list.message };
  const existing = findOurs(list.refunds, input.refundId, null);
  if (existing && mapGatewayStatus(existing.status) !== "failed") {
    return { ok: true, refund: existing };
  }

  const merchant = merchantRefundId(input.refundId, input.attempt);
  const amount = paiseToRupees(input.amountPaise);
  const hash = await sha512Hex(`${cfg.key}|${merchant}|${input.easebuzzId}|${amount}|${cfg.salt}`);
  const r = await postForm(`${cfg.dashboardBase}/transaction/v2/refund`, {
    key: cfg.key,
    merchant_refund_id: merchant,
    easebuzz_id: input.easebuzzId,
    refund_amount: amount,
    hash,
  });
  if ("error" in r) return { ok: false, kind: "unknown", message: r.error };
  if (r.status >= 500 || r.status === 429 || r.json === null) {
    return { ok: false, kind: "unknown", message: errorText(r.json, `gateway HTTP ${r.status}`) };
  }
  const j = r.json as Record<string, unknown>;
  const accepted = j.status === true || j.status === 1 || j.status === "1" || j.status === "true";
  if (!accepted) {
    return { ok: false, kind: "rejected", message: errorText(j, `gateway HTTP ${r.status}`) };
  }
  const parsed = extractRefunds(j)[0];
  return {
    ok: true,
    refund: {
      id: merchant,
      gatewayRefundId: parsed?.gatewayRefundId ?? str(j.refund_id),
      merchantRefundId: merchant,
      // A just-accepted refund is in flight; only the status API's word completes it.
      status:
        parsed?.status && mapGatewayStatus(parsed.status) !== "processed"
          ? parsed.status
          : "queued",
      amountPaise: parsed?.amountPaise ?? rupeesToPaise(j.refund_amount) ?? input.amountPaise,
    },
  };
}
