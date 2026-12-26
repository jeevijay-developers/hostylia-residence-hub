// Executes / confirms the gateway side of an APPROVED refund at Easebuzz.
// Requires the Easebuzz secrets (EASEBUZZ_ENV + key/salt, same as easebuzz-create-order).
// Called by the app with the signed-in staff member's JWT (verify_jwt stays on).
//
//   { refund_id, action: "process" }  APPROVED (or a FAILED gateway refund = retry) -> PROCESSING,
//                                     creates the refund at Easebuzz (or re-uses the live one already
//                                     created for this refund) and records the gateway's verdict.
//   { refund_id, action: "sync" }     re-reads a PROCESSING refund from Easebuzz and records the verdict.
//
// A refund is COMPLETED only by fn_record_refund_gateway_result with a 'processed' verdict from
// Easebuzz itself — never by this request succeeding, and never by approval. Timeouts / 5xx leave
// the refund PROCESSING (the money may have moved); a 4xx refusal marks the attempt FAILED (retryable).
import { createClient } from "npm:@supabase/supabase-js@2.112.2";
import { corsHeaders } from "../_shared/cors.ts";
import { easebuzzConfig, missingConfigMessage } from "../_shared/easebuzz.ts";
import { saveGatewayRefundId } from "../_shared/easebuzz-record.ts";
import {
  createOrFindGatewayRefund,
  fetchGatewayRefund,
  mapGatewayStatus,
  type GatewayResult,
} from "../_shared/easebuzz-refund.ts";
import { isMissingRpc } from "../_shared/http.ts";

function json(body: unknown, status: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, cors);

  const cfg = easebuzzConfig();
  if (!cfg) {
    console.error("[easebuzz-refund]", missingConfigMessage());
    return json({ error: "Online refunds are not available right now." }, 503, cors);
  }

  let body: { refund_id?: string; action?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400, cors);
  }
  const refundId = body.refund_id;
  const action = body.action === "sync" ? "sync" : "process";
  if (!refundId) return json({ error: "refund_id required" }, 400, cors);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const userClient = createClient(url, serviceKey, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const admin = createClient(url, serviceKey);

  const { data: userRes, error: userErr } = await userClient.auth.getUser();
  const userId = userRes?.user?.id;
  if (userErr || !userId) return json({ error: "Unauthorized" }, 401, cors);

  // RLS: the caller must be able to read the refund; then it must be one they may pay out (Hostel Admin or
  // Accountant; a Warden may only raise requests). select("*"): gateway_refund_id is absent before
  // migration 20261226090000.
  const { data: refund } = await userClient
    .from("refunds")
    .select("*")
    .eq("id", refundId)
    .maybeSingle();
  if (!refund) return json({ error: "Refund not found" }, 404, cors);
  const scope = {
    _user_id: userId,
    _tenant_id: refund.tenant_id,
    _property_id: refund.property_id,
  };
  let { data: canProcess, error: permErr } = await userClient.rpc("can_process_refunds", scope);
  if (isMissingRpc(permErr)) {
    ({ data: canProcess, error: permErr } = await userClient.rpc("can_manage_refunds", scope));
  }
  if (permErr) console.error("[easebuzz-refund] permission check failed", permErr.message);
  if (canProcess !== true) return json({ error: "Not authorized to process refunds" }, 403, cors);

  const { data: pay } = await admin
    .from("payments")
    .select("provider, provider_payment_ref")
    .eq("id", refund.payment_id)
    .maybeSingle();
  if (!pay || pay.provider !== "easebuzz" || !pay.provider_payment_ref) {
    return json(
      {
        error: "This refund is not for a gateway payment — record the payout manually.",
        manual: true,
      },
      409,
      cors,
    );
  }

  const easebuzzId = pay.provider_payment_ref;

  const record = async (
    status: "pending" | "processed" | "failed",
    gwId: string | null,
    amount: number | null,
    error: string | null,
  ) => {
    const { data, error: rpcErr } = await admin.rpc("fn_record_refund_gateway_result", {
      p_refund_id: refund.id,
      p_gateway_refund_id: gwId,
      p_gateway_status: status,
      p_amount_paise: amount,
      p_error: error,
    });
    if (rpcErr) throw new Error(rpcErr.message);
    return Array.isArray(data) ? data[0] : data;
  };

  const settle = async (result: GatewayResult) => {
    if (!result.ok) {
      if (result.kind === "rejected") {
        const r = await record("failed", null, null, result.message);
        return json({ state: r?.status ?? "FAILED", message: result.message }, 200, cors);
      }
      const r = await record("pending", null, null, result.message);
      return json(
        {
          state: r?.status ?? "PROCESSING",
          message: `Gateway outcome unknown (${result.message}). Check status shortly.`,
        },
        202,
        cors,
      );
    }
    const gw = result.refund;
    await saveGatewayRefundId(admin, refund, gw.gatewayRefundId, "easebuzz-refund");
    const r = await record(mapGatewayStatus(gw.status), gw.id, gw.amountPaise, null);
    return json({ state: r?.status, gateway_status: gw.status }, 200, cors);
  };

  try {
    if (action === "sync") {
      if (!refund.provider_refund_ref) {
        return json(
          { state: refund.status, message: "No gateway refund has been created yet." },
          200,
          cors,
        );
      }
      return await settle(
        await fetchGatewayRefund(cfg, {
          easebuzzId,
          refundId: refund.id,
          providerRef: refund.provider_refund_ref,
          gatewayRefundId: refund.gateway_refund_id ?? null,
        }),
      );
    }

    // process
    if (refund.status === "APPROVED" || refund.status === "FAILED") {
      const { error: startErr } = await userClient.rpc("fn_start_refund_processing", {
        p_refund_id: refund.id,
      });
      if (startErr) {
        // fn_start_refund_processing RAISEs plain-English business-rule messages (P0001: not approved,
        // balance no longer refundable, ...). Pass those through; anything else stays in the logs.
        if (startErr.code === "P0001") return json({ error: startErr.message }, 409, cors);
        console.error(
          "[easebuzz-refund] fn_start_refund_processing failed",
          startErr.code,
          startErr.message,
        );
        return json({ error: "Refund cannot be processed right now." }, 409, cors);
      }
    } else if (refund.status === "PROCESSING") {
      if (refund.provider_refund_ref) {
        return await settle(
          await fetchGatewayRefund(cfg, {
            easebuzzId,
            refundId: refund.id,
            providerRef: refund.provider_refund_ref,
            gatewayRefundId: refund.gateway_refund_id ?? null,
          }),
        );
      }
      const { data: claimed } = await admin.rpc("fn_claim_refund_gateway_attempt", {
        p_refund_id: refund.id,
      });
      if (!claimed)
        return json(
          { state: "PROCESSING", message: "A gateway attempt is already in progress." },
          202,
          cors,
        );
    } else {
      return json({ error: `Refund cannot be processed from status ${refund.status}` }, 409, cors);
    }

    // The attempt number (bumped by start / claim above) names this attempt's merchant_refund_id. It must be
    // the stored one: a wrong number could skip the look-up of an earlier attempt.
    const { data: fresh, error: freshErr } = await admin
      .from("refunds")
      .select("attempt_count")
      .eq("id", refund.id)
      .maybeSingle();
    const attempt = Number(fresh?.attempt_count);
    if (freshErr || !Number.isInteger(attempt) || attempt < 1) {
      throw new Error(`attempt_count unreadable: ${freshErr?.message ?? "missing"}`);
    }
    // select("*"): gateway_refund_id is absent before migration 20261226090000.
    const { data: others, error: othersErr } = await admin
      .from("refunds")
      .select("*")
      .eq("payment_id", refund.payment_id)
      .neq("id", refund.id);
    if (othersErr) throw new Error(`other refunds unreadable: ${othersErr.message}`);
    return await settle(
      await createOrFindGatewayRefund(cfg, {
        easebuzzId,
        amountPaise: refund.amount_paise,
        refundId: refund.id,
        attempt,
        otherGatewayIds: (others ?? []).flatMap((o) =>
          [o.gateway_refund_id, o.provider_refund_ref].filter((v) => typeof v === "string"),
        ),
      }),
    );
  } catch (e) {
    console.error("[easebuzz-refund] failed", e instanceof Error ? e.message : e);
    return json(
      {
        error:
          "Refund processing hit an error; it is left in its current state. Check status shortly.",
      },
      500,
      cors,
    );
  }
});
