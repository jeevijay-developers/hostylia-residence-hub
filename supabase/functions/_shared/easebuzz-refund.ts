// Easebuzz refund helpers. Used by easebuzz-refund (process / sync), easebuzz-reconcile (background sync)
// and easebuzz-webhook (refund notifications only trigger a re-read from the API; the webhook body itself
// is never trusted).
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
): Promise<
  | { ok: true; refunds: GatewayRefund[] }
  | { ok: false; message: string; httpStatus?: number; errorCode?: string | null }
> {
  const hash = await sha512Hex(`${cfg.key}|${easebuzzId}|${cfg.salt}`);
  const r = await postForm(`${cfg.dashboardBase}/refund/v1/retrieve`, {
    key: cfg.key,
    easebuzz_id: easebuzzId,
    hash,
  });
  if ("error" in r) return { ok: false, message: r.error };
  if (r.status !== 200 || r.json === null) {
    const body = (r.json ?? {}) as Record<string, unknown>;
    return {
      ok: false,
      message: errorText(r.json, `gateway HTTP ${r.status}`),
      httpStatus: r.status,
      errorCode: str(body.error_code),
    };
  }
  const refunds = extractRefunds(r.json);
  // HTTP 200 can still carry a refusal ({ status: false, msg }). Only a text that says there is nothing is
  // an empty list; reading any other one as "no refunds" could create a second refund.
  const answer = r.json as Record<string, unknown>;
  if (refunds.length === 0 && [false, 0, "0", "false"].some((v) => v === answer.status)) {
    const message = errorText(r.json, "gateway refused the lookup");
    if (!/\bnot\s+found\b|\bno\s+(refund|record|data|transaction)/i.test(message))
      return { ok: false, message };
  }
  return { ok: true, refunds };
}

/** HTTP 400 EBRSE01: Easebuzz has nothing to list for this transaction id. A wrong hash has no code. */
export function isNothingToList(list: { httpStatus?: number; errorCode?: string | null }): boolean {
  return list.httpStatus === 400 && list.errorCode?.toUpperCase() === "EBRSE01";
}

/** Attempt number at the end of our merchant_refund_id. */
function attemptOf(r: GatewayRefund): number {
  return Number(/A(\d+)$/i.exec(r.merchantRefundId ?? "")?.[1] ?? 0);
}

/**
 * Our refund at the gateway. With a stored reference, only that very refund: an earlier failed attempt of
 * the same refund must never answer for the current one. Without one, any attempt with our prefix,
 * preferring one that has not failed, then the latest attempt.
 */
export function findOurs(
  refunds: GatewayRefund[],
  refundId: string,
  providerRef: string | null,
  gatewayRefundId: string | null = null,
): GatewayRefund | null {
  if (providerRef || gatewayRefundId) {
    const wanted = [providerRef, gatewayRefundId].flatMap((v) => (v ? [v.toUpperCase()] : []));
    return (
      refunds.find((r) =>
        [r.id, r.merchantRefundId, r.gatewayRefundId].some(
          (v) => v !== null && wanted.includes(v.toUpperCase()),
        ),
      ) ?? null
    );
  }
  const prefix = merchantRefundPrefix(refundId);
  const mine = refunds
    .filter((r) => (r.merchantRefundId ?? "").toUpperCase().startsWith(prefix))
    .sort((a, b) => attemptOf(b) - attemptOf(a));
  return mine.find((r) => mapGatewayStatus(r.status) !== "failed") ?? mine[0] ?? null;
}

/** Re-read one of our refunds (sync / webhook nudge). */
export async function fetchGatewayRefund(
  cfg: EasebuzzConfig,
  input: {
    easebuzzId: string;
    refundId: string;
    providerRef: string | null;
    gatewayRefundId?: string | null;
  },
): Promise<GatewayResult> {
  const list = await listGatewayRefunds(cfg, input.easebuzzId);
  if (!list.ok) return { ok: false, kind: "unknown", message: list.message };
  const found = findOurs(
    list.refunds,
    input.refundId,
    input.providerRef,
    input.gatewayRefundId ?? null,
  );
  if (!found)
    return { ok: false, kind: "unknown", message: "Refund not visible at the gateway yet" };
  // Keep the reference we already stored: the status API may name the same refund only by its own id, and
  // fn_record_refund_gateway_result refuses a different one.
  return { ok: true, refund: { ...found, id: input.providerRef ?? found.id } };
}

/**
 * Create the gateway refund for one of OUR refunds — or return the live one that already exists
 * (covers "created but we never saw the answer"). A failed earlier attempt is ignored. The first attempt
 * cannot have an earlier one, so it does not depend on the lookup; for a later attempt, "nothing to list"
 * is an empty list and any other lookup failure stops here (a second refund must never be created blind).
 * The same goes for a live refund of the same amount that the gateway lists without a merchant id, unless it
 * is known to belong to another refund (`otherGatewayIds`): it may be the attempt we got no answer for.
 */
export async function createOrFindGatewayRefund(
  cfg: EasebuzzConfig,
  input: {
    easebuzzId: string;
    amountPaise: number;
    refundId: string;
    attempt: number;
    /** Easebuzz ids of the payment's other refunds. */
    otherGatewayIds?: string[];
  },
): Promise<GatewayResult> {
  if (input.attempt > 1) {
    const list = await listGatewayRefunds(cfg, input.easebuzzId);
    if (!list.ok && !isNothingToList(list)) {
      return { ok: false, kind: "unknown", message: list.message };
    }
    const existing = list.ok ? findOurs(list.refunds, input.refundId, null) : null;
    if (existing && mapGatewayStatus(existing.status) !== "failed") {
      return { ok: true, refund: existing };
    }
    const unidentified = (list.ok ? list.refunds : []).some(
      (r) =>
        !r.merchantRefundId &&
        mapGatewayStatus(r.status) !== "failed" &&
        (r.amountPaise === null || r.amountPaise === input.amountPaise) &&
        !input.otherGatewayIds?.includes(r.id),
    );
    if (unidentified) {
      return {
        ok: false,
        kind: "unknown",
        message: "The gateway already lists a refund of this amount that may be this one",
      };
    }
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
