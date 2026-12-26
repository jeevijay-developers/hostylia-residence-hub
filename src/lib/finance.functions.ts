import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Json } from "@/integrations/supabase/types";
import { hasBackendCapability } from "@/lib/backend-capabilities";
import { payErrorCode } from "@/lib/easebuzz-result";
import { resolveInvoiceFilter } from "@/lib/finance";
import { isRangeValid, isoDateSchema } from "@/lib/report-range";
import {
  fillStudentEmbeds,
  matchStudentIdsByName,
  nameEmbed,
} from "@/lib/student-finance-directory";
import {
  feePlanFormSchema,
  recordPaymentSchema,
  initiateRefundSchema,
  approveRefundSchema,
  createPaymentOrderSchema,
  easebuzzOrderSchema,
  reconcileAnswerSchema,
  reconcilePaymentOrderSchema,
  simulatedPaymentSchema,
  type PayErrorCode,
  type ReconcileState,
  createInvoiceSchema,
  editInvoiceSchema,
} from "@/schemas/finance";

const edgeErrorSchema = z.object({ error: z.string().optional() }).passthrough();
const cashPaymentResultSchema = z.object({
  ok: z.literal(true),
  payment_id: z.string().uuid(),
  payment_number: z.string(),
});

type FinanceAuditRow = {
  tenant_id: string;
  property_id: string | null;
  actor_user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_data?: Json | null;
  after_data?: Json | null;
};

/** audit_logs has no client INSERT policy. Service role only, same as student.functions.ts. */
async function writeFinanceAudit(row: FinanceAuditRow) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("audit_logs").insert(row);
    if (error) console.warn("[finance] audit_logs insert failed", error.message);
  } catch (e) {
    console.warn("[finance] audit_logs insert failed", e);
  }
}

/**
 * Create or update a fee plan and its components in one call.
 * Accountant / Hostel Admin only (enforced by RLS).
 *
 * When `data.id` is present this edits the existing plan + reconciles its
 * components in place (update by id / insert new / soft-remove dropped
 * ones) instead of inserting a fresh row — otherwise every "edit" from the
 * UI would silently create a duplicate fee plan.
 */
export const upsertFeePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => feePlanFormSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: prop, error: pErr } = await supabase
      .from("properties")
      .select("tenant_id")
      .eq("id", data.property_id)
      .single();
    if (pErr || !prop) throw new Error("Property not found");

    if (!data.id) {
      const { data: plan, error: fErr } = await supabase
        .from("fee_plans")
        .insert({
          tenant_id: prop.tenant_id,
          property_id: data.property_id,
          name: data.name,
          code: data.code,
          billing_frequency: data.billing_frequency,
          due_day: data.due_day,
          grace_period_days: data.grace_period_days,
          late_fee_type: data.late_fee_type,
          late_fee_value: data.late_fee_value,
          status: data.status,
          effective_from: data.effective_from,
          effective_until: data.effective_until || null,
          created_by: userId,
        })
        .select("id")
        .single();
      if (fErr) throw new Error(fErr.message);

      const rows = data.components.map((c, i) => ({
        tenant_id: prop.tenant_id,
        property_id: data.property_id,
        fee_plan_id: plan.id,
        name: c.name,
        component_type: c.component_type,
        amount_paise: c.amount_paise,
        allow_zero_amount: c.allow_zero_amount,
        is_refundable: c.is_refundable,
        is_taxable: c.is_taxable,
        tax_rate_basis_points: c.tax_rate_basis_points,
        display_order: i * 10,
      }));
      const { error: cErr } = await supabase.from("fee_plan_components").insert(rows);
      if (cErr) throw new Error(cErr.message);

      return { fee_plan_id: plan.id };
    }

    // Edit path — same plan row, no duplicate.
    const { data: existing, error: exErr } = await supabase
      .from("fee_plans")
      .select("id")
      .eq("id", data.id)
      .eq("property_id", data.property_id)
      .is("deleted_at", null)
      .single();
    if (exErr || !existing) throw new Error("Fee plan not found");

    const { error: uErr } = await supabase
      .from("fee_plans")
      .update({
        name: data.name,
        code: data.code,
        billing_frequency: data.billing_frequency,
        due_day: data.due_day,
        grace_period_days: data.grace_period_days,
        late_fee_type: data.late_fee_type,
        late_fee_value: data.late_fee_value,
        status: data.status,
        effective_from: data.effective_from,
        effective_until: data.effective_until || null,
      })
      .eq("id", data.id);
    if (uErr) throw new Error(uErr.message);

    const { data: currentComps, error: ccErr } = await supabase
      .from("fee_plan_components")
      .select("id")
      .eq("fee_plan_id", data.id)
      .eq("is_active", true);
    if (ccErr) throw new Error(ccErr.message);

    const submittedIds = new Set(data.components.filter((c) => c.id).map((c) => c.id as string));
    const removedIds = (currentComps ?? []).map((c) => c.id).filter((id) => !submittedIds.has(id));
    if (removedIds.length) {
      // Soft-remove, not delete — a component already baked into historical
      // invoice totals must stay resolvable; it just stops appearing in the plan.
      const { error: dErr } = await supabase
        .from("fee_plan_components")
        .update({ is_active: false })
        .in("id", removedIds);
      if (dErr) throw new Error(dErr.message);
    }

    for (const [i, c] of data.components.entries()) {
      if (c.id) {
        const { error: ucErr } = await supabase
          .from("fee_plan_components")
          .update({
            name: c.name,
            component_type: c.component_type,
            amount_paise: c.amount_paise,
            allow_zero_amount: c.allow_zero_amount,
            is_refundable: c.is_refundable,
            is_taxable: c.is_taxable,
            tax_rate_basis_points: c.tax_rate_basis_points,
            display_order: i * 10,
            is_active: true,
          })
          .eq("id", c.id);
        if (ucErr) throw new Error(ucErr.message);
      } else {
        const { error: icErr } = await supabase.from("fee_plan_components").insert({
          tenant_id: prop.tenant_id,
          property_id: data.property_id,
          fee_plan_id: data.id,
          name: c.name,
          component_type: c.component_type,
          amount_paise: c.amount_paise,
          allow_zero_amount: c.allow_zero_amount,
          is_refundable: c.is_refundable,
          is_taxable: c.is_taxable,
          tax_rate_basis_points: c.tax_rate_basis_points,
          display_order: i * 10,
        });
        if (icErr) throw new Error(icErr.message);
      }
    }

    return { fee_plan_id: data.id };
  });

/**
 * Delete (VCEDX) for fee plans. A plan still backing an active allocation
 * can't be safely removed — deactivating it (status=INACTIVE) blocks it
 * from new billing while leaving current tenants' invoicing intact.
 * Otherwise it's soft-deleted outright.
 */
const feePlanIdSchema = z.object({ fee_plan_id: z.string().uuid() });

export const deleteOrDeactivateFeePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => feePlanIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { count, error: cErr } = await supabase
      .from("allocations")
      .select("id", { count: "exact", head: true })
      .eq("fee_plan_id", data.fee_plan_id)
      .eq("status", "ACTIVE")
      .is("deleted_at", null);
    if (cErr) throw new Error(cErr.message);

    if (count && count > 0) {
      const { error } = await supabase
        .from("fee_plans")
        .update({ status: "INACTIVE" })
        .eq("id", data.fee_plan_id);
      if (error) throw new Error(error.message);
      return { mode: "deactivated" as const, active_allocations: count };
    }

    const { error } = await supabase
      .from("fee_plans")
      .update({ status: "ARCHIVED", deleted_at: new Date().toISOString(), deleted_by: userId })
      .eq("id", data.fee_plan_id);
    if (error) throw new Error(error.message);
    return { mode: "deleted" as const, active_allocations: 0 };
  });

const propertyIdSchema = z.object({ property_id: z.string().uuid() });

/**
 * Active fee plans for a property — same query/shape as Admin's own
 * client-side fetch (admin.allocations.tsx's feePlansQ), so the Warden
 * "Allocate Bed" flow (which reuses that same board) sees the identical
 * plan list. Fee plans are otherwise a finance-permission-gated resource
 * (fee_plans_view, default false for Warden) — allocation creation
 * shouldn't depend on an Admin separately granting that finance
 * permission just so a Warden can pick the plan required to complete an
 * allocation they're already authorized to create. Authorization here is
 * narrow: the caller must have an active staff assignment at this
 * property (any role), not the fee_plans_view permission itself.
 */
export const listActiveFeePlansForAllocation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => propertyIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: assignment, error: aErr } = await supabase
      .from("role_assignments")
      .select("id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .or(`property_id.eq.${data.property_id},property_id.is.null`)
      .limit(1)
      .maybeSingle();
    if (aErr) throw new Error(aErr.message);
    if (!assignment) throw new Error("Not staff at this property");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: plans, error } = await supabaseAdmin
      .from("fee_plans")
      .select("id, name, code")
      .eq("property_id", data.property_id)
      .eq("status", "ACTIVE")
      .is("deleted_at", null)
      .order("name");
    if (error) throw new Error(error.message);
    return plans ?? [];
  });

/**
 * Record a manual (cash/cheque/bank-transfer) payment against an invoice.
 * Payment CAPTURED, trigger recomputes invoice status.
 *
 * The status/balance check, the insert, and (RULES.md 19.3/19.5) the
 * first-payment allocation/student/bed activation all happen atomically
 * inside record_manual_payment() (SELECT ... FOR UPDATE on the invoice row,
 * PENDING_PAYMENT allocation lookup + activate_allocation() in the same
 * transaction). This used to be a separate client-driven round-trip after
 * the payment RPC — depending on correctly reading `student_id` back off a
 * non-SETOF RPC response — which is why payments were landing CAPTURED
 * while the allocation stayed stuck at PENDING_PAYMENT.
 */
export const recordManualPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => recordPaymentSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    // B12 live: the same path the mobile app uses (record-cash-payment Edge Function ->
    // fn_record_cash_payment). It wraps record_manual_payment, is idempotent on the dialog's
    // intent key (a double submit or a retried request never records the money twice), writes
    // the MANUAL_PAYMENT_RECORDED audit row and generates the receipt itself.
    if (await hasBackendCapability(supabase, "B12")) {
      const { data: out, error } = await supabase.functions.invoke("record-cash-payment", {
        body: {
          invoice_id: data.invoice_id,
          mode: data.mode,
          amount_paise: data.amount_paise,
          offline_reference: data.offline_reference || null,
          cheque_date: data.cheque_date || null,
          notes: data.notes || null,
          idempotency_key: data.idempotency_key ?? crypto.randomUUID(),
        },
      });
      if (error) {
        let message = "We couldn't record this payment. Please try again.";
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === "function") {
          try {
            const body: unknown = await ctx.json();
            const parsed = edgeErrorSchema.safeParse(body);
            if (parsed.success && parsed.data.error) message = parsed.data.error;
          } catch {
            // Body wasn't JSON: keep the generic message.
          }
        }
        throw new Error(message);
      }
      const parsed = cashPaymentResultSchema.safeParse(out);
      if (!parsed.success)
        throw new Error("Payment saved status is unclear. Refresh before retrying.");
      return { payment_id: parsed.data.payment_id, payment_number: parsed.data.payment_number };
    }

    const { data: pay, error: pErr } = await supabase.rpc("record_manual_payment", {
      p_invoice_id: data.invoice_id,
      p_mode: data.mode,
      p_amount_paise: data.amount_paise,
      // Omitted = the SQL default (NULL), same as sending null.
      p_offline_reference: data.offline_reference || undefined,
      p_cheque_date: data.cheque_date || undefined,
      p_notes: data.notes || undefined,
    });
    if (pErr) throw new Error(pErr.message);

    // Fire-and-forget receipt generation (Edge Function will TODO delivery)
    try {
      await supabase.functions.invoke("generate-receipt", { body: { payment_id: pay.id } });
    } catch (e) {
      console.warn("[recordManualPayment] receipt generation failed", e);
    }

    await writeFinanceAudit({
      tenant_id: pay.tenant_id,
      property_id: pay.property_id,
      actor_user_id: userId,
      action: "MANUAL_PAYMENT_RECORDED",
      entity_type: "payments",
      entity_id: pay.id,
      after_data: {
        invoice_id: data.invoice_id,
        amount_paise: data.amount_paise,
        mode: data.mode,
        payment_number: pay.payment_number,
        offline_reference: data.offline_reference || null,
      },
    });

    return { payment_id: pay.id, payment_number: pay.payment_number };
  });

type RefundReplayClient = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        value: string,
      ) => {
        eq: (
          col: string,
          value: string,
        ) => {
          maybeSingle: () => PromiseLike<{
            data: {
              id: string;
              refund_number: string;
              payment_id: string;
              amount_paise: number;
              initiated_by: string | null;
            } | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
};

/**
 * The refund an earlier attempt of the same intent created (B24 refunds.client_request_id), read as the
 * caller (RLS). A key reused for a different refund is refused, like fn_refunds_idempotent_replay does.
 */
async function findReplayedRefund(
  supabaseClient: object,
  key: string,
  expect: { payment_id: string; amount_paise: number; userId: string },
) {
  // client_request_id is not in the generated DB types until they are regenerated after B24.
  const db = supabaseClient as RefundReplayClient;
  const { data, error } = await db
    .from("refunds")
    .select("id, refund_number, payment_id, amount_paise, initiated_by")
    .eq("client_request_id", key)
    .eq("initiated_by", expect.userId)
    .maybeSingle();
  if (error || !data) return null;
  if (data.payment_id !== expect.payment_id || data.amount_paise !== expect.amount_paise) {
    throw new Error("This request was already used for a different refund. Please start again.");
  }
  return { refund_id: data.id, refund_number: data.refund_number };
}

/**
 * Initiate a refund (Accountant). Enters PENDING_APPROVAL.
 * Enforcement: initiated_by=auth.uid() (RLS INSERT policy).
 *
 * Idempotent per user intent once B24 is live: the form sends one client_request_id per intent, a
 * replay returns the refund the first attempt created (checked BEFORE the balance check, which the
 * first refund already used up) and a concurrent replay is caught by the DB trigger
 * (23505 / REFUND_IDEMPOTENT_REPLAY, DETAIL = existing id). Same contract as mobile useRequestRefund.
 */
export const initiateRefund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => initiateRefundSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const requestKey =
      data.client_request_id && (await hasBackendCapability(supabase, "B24"))
        ? data.client_request_id
        : null;
    if (requestKey) {
      const replay = await findReplayedRefund(supabase, requestKey, {
        payment_id: data.payment_id,
        amount_paise: data.amount_paise,
        userId,
      });
      if (replay) return replay;
    }
    const { data: pay, error: pErr } = await supabase
      .from("payments")
      .select("tenant_id, property_id, student_id, amount_paise, status")
      .eq("id", data.payment_id)
      .single();
    if (pErr || !pay) throw new Error("Payment not found");
    if (pay.status !== "CAPTURED" && pay.status !== "PARTIALLY_REFUNDED") {
      throw new Error("Only a captured payment can be refunded");
    }
    // Refundable = payment minus every refund that is still alive (completed or in flight).
    const { data: live } = await supabase
      .from("refunds")
      .select("amount_paise")
      .eq("payment_id", data.payment_id)
      .not("status", "in", "(REJECTED,CANCELLED,FAILED)");
    const alreadyRefunded = (live ?? []).reduce((sum, r) => sum + r.amount_paise, 0);
    if (data.amount_paise > pay.amount_paise - alreadyRefunded) {
      throw new Error(
        `Refund exceeds the refundable balance of this payment (₹${((pay.amount_paise - alreadyRefunded) / 100).toFixed(2)} left)`,
      );
    }

    // Move-out deposit refunds go Warden clearance -> Admin approval; plain
    // refunds keep entering PENDING_APPROVAL exactly as before.
    const initialStatus = data.requires_deposit_clearance
      ? "PENDING_VERIFICATION"
      : "PENDING_APPROVAL";

    const row = {
      tenant_id: pay.tenant_id,
      property_id: pay.property_id,
      student_id: pay.student_id,
      payment_id: data.payment_id,
      refund_number: "",
      amount_paise: data.amount_paise,
      reason: data.reason,
      mode: data.mode,
      status: initialStatus,
      initiated_by: userId,
      allocation_id: data.allocation_id ?? null,
      requires_deposit_clearance: data.requires_deposit_clearance ?? false,
    };
    // client_request_id is not in the generated insert type until types are regenerated after B24.
    const { data: ref, error } = await supabase
      .from("refunds")
      .insert(requestKey ? ({ ...row, client_request_id: requestKey } as typeof row) : row)
      .select("id, refund_number")
      .single();
    if (error?.hint === "REFUND_IDEMPOTENT_REPLAY" && requestKey) {
      // A concurrent attempt of the same intent won: answer with its refund.
      const replay = await findReplayedRefund(supabase, requestKey, {
        payment_id: data.payment_id,
        amount_paise: data.amount_paise,
        userId,
      });
      if (replay) return replay;
    }
    if (error) throw new Error(error.message);

    await writeFinanceAudit({
      tenant_id: pay.tenant_id,
      property_id: pay.property_id,
      actor_user_id: userId,
      action: "REFUND_INITIATED",
      entity_type: "refunds",
      entity_id: ref.id,
      after_data: {
        payment_id: data.payment_id,
        amount_paise: data.amount_paise,
        reason: data.reason,
        mode: data.mode,
        status: initialStatus,
        allocation_id: data.allocation_id ?? null,
        refund_number: ref.refund_number,
      },
    });

    return { refund_id: ref.id, refund_number: ref.refund_number };
  });

// ---- Refund execution (approved -> processing -> gateway confirmation) ----

async function refundFunctionError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const body = await ctx.json();
      if (body?.error) return String(body.error);
    } catch {
      // not JSON — fall through to the generic SDK message
    }
  }
  return error instanceof Error ? error.message : "Refund processing failed";
}

type RefundRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ error: { message: string } | null }>;
};

async function invokeRefundGateway(
  supabaseClient: object,
  refundId: string,
  action: "process" | "sync",
) {
  const supabase = supabaseClient as {
    functions: {
      invoke: (
        name: string,
        opts: { body: unknown },
      ) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
  const { data, error } = await supabase.functions.invoke("easebuzz-refund", {
    body: { refund_id: refundId, action },
  });
  if (error) throw new Error(await refundFunctionError(error));
  return data as { state?: string; gateway_status?: string; message?: string };
}

/**
 * Sends an APPROVED refund (or retries a FAILED gateway refund) to the payment gateway. The refund is
 * COMPLETED only when the gateway itself reports success — by this call's follow-up, "Check status",
 * or the gateway's webhook. Authorization (can_process_refunds: Hostel Admin, or an Accountant with the
 * refunds key; never a Warden) is enforced by the Edge Function and by fn_start_refund_processing, not here.
 */
export const processRefund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => z.object({ refund_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) =>
    invokeRefundGateway(context.supabase, data.refund_id, "process"),
  );

/** Re-reads a PROCESSING gateway refund from the gateway and records its verdict. */
export const syncRefundStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => z.object({ refund_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) =>
    invokeRefundGateway(context.supabase, data.refund_id, "sync"),
  );

/**
 * Offline payments (cash / cheque / bank transfer) have no gateway: an Accountant or Hostel Admin records
 * the real payout with its reference. fn_complete_refund refuses this path for gateway payments.
 */
export const recordManualRefundPayout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z
      .object({ refund_id: z.string().uuid(), reference: z.string().trim().min(3).max(120) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const client = context.supabase as unknown as RefundRpc;
    const { data: row, error: readErr } = await context.supabase
      .from("refunds")
      .select("status")
      .eq("id", data.refund_id)
      .maybeSingle();
    if (readErr || !row) throw new Error("Refund not found");
    if (row.status === "APPROVED") {
      const { error } = await client.rpc("fn_start_refund_processing", {
        p_refund_id: data.refund_id,
      });
      if (error) throw new Error(error.message);
    }
    const { error } = await client.rpc("fn_complete_refund", {
      p_refund_id: data.refund_id,
      p_decision: "COMPLETED",
      p_provider_refund_ref: data.reference,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * Deposit clearance: the step before approval of a move-out refund. VERIFIED sends the refund on for a
 * Hostel Admin's approval, REJECTED ends it and needs a reason. fn_verify_refund_clearance checks the
 * caller (Hostel Admin, or a Warden with refund_verification); trg_refunds_audit records the change.
 */
export const verifyRefundClearance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z
      .object({
        refund_id: z.string().uuid(),
        decision: z.enum(["VERIFIED", "REJECTED"]),
        notes: z.string().trim().max(500),
      })
      .refine((v) => v.decision === "VERIFIED" || v.notes.length >= 3, {
        message: "Give a reason (at least 3 characters)",
        path: ["notes"],
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.rpc("fn_verify_refund_clearance", {
      p_refund_id: data.refund_id,
      p_decision: data.decision,
      p_notes: data.notes || undefined,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

/**
 * Approve or reject a refund. Calls the SECURITY DEFINER RPC that enforces
 * Hostel-Admin role + self-approval block.
 */
export const decideRefund = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => approveRefundSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: beforeRow, error: readErr } = await supabase
      .from("refunds")
      .select(
        "tenant_id, property_id, payment_id, amount_paise, status, reason, mode, refund_number, initiated_by, approved_by, approved_at, decision_reason",
      )
      .eq("id", data.refund_id)
      .single();
    if (readErr || !beforeRow) throw new Error("Refund not found");

    const refundAuditSnapshot = (row: {
      payment_id: string;
      amount_paise: number;
      status: string;
      reason: string | null;
      mode: string;
      refund_number: string;
      initiated_by: string;
      approved_by: string | null;
      approved_at: string | null;
      decision_reason: string | null;
    }) => ({
      payment_id: row.payment_id,
      amount_paise: row.amount_paise,
      status: row.status,
      reason: row.reason,
      mode: row.mode,
      refund_number: row.refund_number,
      initiated_by: row.initiated_by,
      approved_by: row.approved_by,
      approved_at: row.approved_at,
      decision_reason: row.decision_reason,
    });

    const before_data = refundAuditSnapshot(beforeRow);

    const { data: out, error } = await supabase.rpc("fn_approve_refund", {
      p_refund_id: data.refund_id,
      p_decision: data.decision,
      p_reason: data.reason,
    });
    if (error) throw new Error(error.message);

    const refund = Array.isArray(out) ? out[0] : out;
    // B21 (20261208091500): fn_approve_refund writes this exact REFUND_APPROVED / REFUND_REJECTED row in
    // the same transaction as the decision, for web and mobile alike. Only an older database without
    // it still needs the service-role row here.
    const auditedInDb = await hasBackendCapability(supabase, "B21");
    if (refund?.id && !auditedInDb) {
      await writeFinanceAudit({
        tenant_id: refund.tenant_id,
        property_id: refund.property_id,
        actor_user_id: userId,
        action: data.decision === "APPROVED" ? "REFUND_APPROVED" : "REFUND_REJECTED",
        entity_type: "refunds",
        entity_id: refund.id,
        before_data,
        after_data: {
          ...refundAuditSnapshot(refund),
          decision: data.decision,
        },
      });
    }

    return { ok: true as const, refund: out };
  });

/**
 * Start an Easebuzz checkout for an invoice.
 * Calls the easebuzz-create-order Edge Function (Easebuzz key/salt live only there). A refusal comes
 * back as `{ error: { code } }`, never as the function's raw text: the fees screens show their own copy
 * per code (same list as the mobile app).
 */
export const createPaymentOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => createPaymentOrderSchema.parse(d))
  .handler(async ({ data, context }) => {
    const refuse = (code: PayErrorCode) => ({ error: { code } });
    const { data: out, error } = await context.supabase.functions.invoke<unknown>(
      "easebuzz-create-order",
      { body: { invoice_id: data.invoice_id, client: "web" } },
    );
    if (error) {
      // FunctionsHttpError.message is always the generic "non-2xx status code"; the reason is in the
      // still unread response body on error.context.
      const ctx = (error as { context?: Partial<Response> }).context;
      let message = "";
      if (typeof ctx?.json === "function") {
        try {
          message = edgeErrorSchema.parse(await ctx.json()).error ?? "";
        } catch {
          // Not our JSON error shape: the status alone decides.
        }
      }
      return refuse(payErrorCode(typeof ctx?.status === "number" ? ctx.status : null, message));
    }
    const simulated = simulatedPaymentSchema.safeParse(out);
    if (simulated.success) return simulated.data;
    const order = easebuzzOrderSchema.safeParse(out);
    if (order.success) return order.data;
    console.error("[finance] easebuzz-create-order returned an unexpected shape");
    return refuse("generic");
  });

/** The browser waits for this answer between polls, so a slow gateway must not hold it for long. */
const RECONCILE_TIMEOUT_MS = 10_000;

/**
 * Asks easebuzz-reconcile to look one checkout up at the gateway and record it when it was paid, for a
 * webhook that is late or lost. Never proof for the payer: "paid" only means the `payments` row can be
 * read now. Every error (rate limit, gateway down, function not deployed) is `state: null`, i.e. no
 * information: the caller keeps waiting for the row.
 */
export const reconcilePaymentOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => reconcilePaymentOrderSchema.parse(d))
  .handler(async ({ data, context }): Promise<{ state: ReconcileState | null }> => {
    const { data: out, error } = await context.supabase.functions.invoke<unknown>(
      "easebuzz-reconcile",
      { body: { payment_order_id: data.payment_order_id }, timeout: RECONCILE_TIMEOUT_MS },
    );
    const answer = error ? null : reconcileAnswerSchema.safeParse(out);
    return { state: answer?.success ? answer.data.state : null };
  });

/**
 * Daily/monthly collection series for the Finance Overview charts (migration
 * 20261127090000, fn_collection_series). Same invoice cohort and refund
 * reconciliation as getCollectionReport (reports.functions.ts /
 * fn_collection_report), just split by day or month of the invoice's issue
 * date instead of collapsed into one total — so summing collected_paise
 * across every row this returns for a given range always equals
 * getCollectionReport's collected_paise for that same range.
 */
const collectionSeriesFilter = z
  .object({
    property_id: z.string().uuid(),
    from: isoDateSchema,
    to: isoDateSchema,
    granularity: z.enum(["day", "month"]),
  })
  .refine((v) => isRangeValid(v.from, v.to), "The start date must not be after the end date");

export interface CollectionSeriesPoint {
  period: string;
  received_paise: number;
  refunded_paise: number;
  collected_paise: number;
}

export const getCollectionSeries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => collectionSeriesFilter.parse(d))
  .handler(async ({ data, context }): Promise<CollectionSeriesPoint[]> => {
    const rpcClient = context.supabase as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => PromiseLike<{
        data: Record<string, unknown>[] | null;
        error: { message: string } | null;
      }>;
    };
    const { data: rows, error } = await rpcClient.rpc("fn_collection_series", {
      p_property_id: data.property_id,
      p_from: data.from,
      p_to: data.to,
      p_granularity: data.granularity,
    });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r) => ({
      period: String(r.period),
      received_paise: Number(r.received_paise ?? 0),
      refunded_paise: Number(r.refunded_paise ?? 0),
      collected_paise: Number(r.collected_paise ?? 0),
    }));
  });

/**
 * The property's own calendar date ("YYYY-MM-DD", properties.timezone, default Asia/Kolkata): the clock the
 * daily OVERDUE job and the Reports overdue count (fn_collection_report) both use.
 */
async function propertyLocalToday(supabase: unknown, propertyId: string): Promise<string> {
  const client = supabase as {
    from: (t: string) => {
      select: (c: string) => {
        eq: (
          c: string,
          v: string,
        ) => {
          maybeSingle: () => PromiseLike<{ data: { timezone?: string | null } | null }>;
        };
      };
    };
  };
  const { data } = await client
    .from("properties")
    .select("timezone")
    .eq("id", propertyId)
    .maybeSingle();
  const format = (timeZone: string) => {
    const p: Record<string, string> = {};
    for (const part of new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date())) {
      p[part.type] = part.value;
    }
    return `${p.year}-${p.month}-${p.day}`;
  };
  try {
    return format(data?.timezone || "Asia/Kolkata");
  } catch {
    return format("Asia/Kolkata");
  }
}

/**
 * Fetch invoices + student names for a property (staff view).
 */
export const listPropertyInvoices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z
      .object({
        property_id: z.string().uuid(),
        status: z.string().optional(),
        search: z.string().optional(),
        // Reports drill-down: past-due invoices that still carry a balance (the Overdue Invoices KPI),
        // optionally limited to an issue-date range. Same predicate as fn_collection_report.
        overdue: z.boolean().optional(),
        issue_from: isoDateSchema.optional(),
        issue_to: isoDateSchema.optional(),
        page: z.number().int().min(0).default(0),
        // Capped well above the UI's own page size (20) so a bulk CSV export
        // can request everything in one call without needing a separate
        // "export" endpoint, while still bounding the worst case.
        pageSize: z.number().int().min(1).max(5000).default(20),
        // Column sort for the invoice table (whitelisted — never a raw column name from the client).
        sort_by: z
          .enum([
            "issue_date",
            "due_date",
            "total_paise",
            "paid_paise",
            "balance_paise",
            "invoice_number",
          ])
          .default("issue_date"),
        sort_dir: z.enum(["asc", "desc"]).default("desc"),
      })
      .refine(
        (v) => isRangeValid(v.issue_from, v.issue_to),
        "The start date must not be after the end date",
      )
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase } = context;

    // Search matches invoice_number OR student name. The student name lives
    // on a joined table, which the JS client can't .ilike() directly — so a
    // matching student_id list is resolved first (scoped to this property,
    // same RLS-bound client) and combined into a single .or() filter, rather
    // than filtering client-side after the fact (which would only search
    // whatever happened to be on the current page).
    // A finance-only Accountant reads no students rows since B25 (S3): the helper then asks the
    // finance directory (name / admission number) instead of the base table.
    const studentIds = data.search
      ? await matchStudentIdsByName(supabase, data.property_id, data.search, 500)
      : [];

    let q = supabase
      .from("invoices")
      .select(
        "id, invoice_number, student_id, allocation_id, fee_plan_id, billing_period_start, billing_period_end, issue_date, due_date, status, subtotal_paise, tax_paise, total_paise, paid_paise, balance_paise, notes, void_reason, students(full_name), fee_plans(name), allocations(rooms(room_number), beds(code))",
        { count: "exact" },
      )
      .eq("property_id", data.property_id)
      .is("deleted_at", null)
      .order(data.sort_by, { ascending: data.sort_dir === "asc" })
      // Tie-breakers keep paging stable when many rows share a date or amount.
      .order("invoice_number", { ascending: false })
      .order("id", { ascending: true })
      .range(data.page * data.pageSize, data.page * data.pageSize + data.pageSize - 1);
    // Every filter is a literal stored status (the dropdown value IS the status; see
    // INVOICE_FILTER_OPTIONS). OVERDUE is now accurate at rest because fn_mark_overdue_invoices
    // flips past-due invoices daily and fn_recompute_invoice keeps them OVERDUE. "OUTSTANDING"
    // is the dashboard's Total Outstanding link: anything still carrying a balance.
    const filter = resolveInvoiceFilter(data.status);
    if (data.issue_from) q = q.gte("issue_date", data.issue_from);
    if (data.issue_to) q = q.lte("issue_date", data.issue_to);
    if (data.overdue) {
      // Everything the Overdue Invoices KPI counts: due date before the property's today, balance still
      // positive (partially paid included), and not DRAFT / VOID / PAID / fully REFUNDED.
      const today = await propertyLocalToday(supabase, data.property_id);
      q = q
        .gt("balance_paise", 0)
        .lt("due_date", today)
        .not("status", "in", "(DRAFT,VOID,PAID,REFUNDED)");
    } else if (filter.kind === "outstanding") {
      q = q.gt("balance_paise", 0).not("status", "in", "(PAID,VOID,REFUNDED)");
    } else if (filter.kind === "status") {
      q = q.eq("status", filter.status);
    }
    if (data.search) {
      const idList = studentIds.length
        ? studentIds.join(",")
        : "00000000-0000-0000-0000-000000000000";
      q = q.or(`invoice_number.ilike.%${data.search}%,student_id.in.(${idList})`);
    }
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    const withNames = await fillStudentEmbeds(supabase, rows ?? [], (r) => r.students, nameEmbed);
    return { rows: withNames, total: count ?? 0 };
  });

/**
 * Manual/ad-hoc invoice creation (Create — VCEDX). Covers one-off charges
 * and corrections; the recurring monthly case is already handled by the
 * `fn_generate_invoices` pg_cron job. Mirrors that function's component
 * rollup exactly so a manually-created invoice totals the same way an
 * automated one would. RLS (`invoices_staff_all`) restricts this to
 * HOSTEL_ADMIN/ACCOUNTANT already; the uniqueness index on
 * (allocation_id, billing_period, fee_plan_id) blocks double-billing a
 * period that the cron job (or a prior manual create) already covered.
 */
export const createManualInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => createInvoiceSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;

    const { data: alloc, error: aErr } = await supabase
      .from("allocations")
      .select("tenant_id, property_id, student_id, fee_plan_id, status")
      .eq("id", data.allocation_id)
      .single();
    if (aErr || !alloc) throw new Error("Allocation not found");
    if (alloc.status !== "ACTIVE") throw new Error("Allocation is not active");
    if (!alloc.fee_plan_id) throw new Error("Allocation has no fee plan assigned");

    const { data: comps, error: cErr } = await supabase
      .from("fee_plan_components")
      .select("amount_paise, is_taxable, tax_rate_basis_points")
      .eq("fee_plan_id", alloc.fee_plan_id)
      .eq("is_active", true)
      .in("component_type", ["RENT", "MESS", "MAINTENANCE", "OTHER"]);
    if (cErr) throw new Error(cErr.message);

    let subtotal = 0;
    let tax = 0;
    for (const c of comps ?? []) {
      subtotal += c.amount_paise;
      if (c.is_taxable) tax += Math.floor((c.amount_paise * c.tax_rate_basis_points) / 10000);
    }
    if (subtotal <= 0) throw new Error("Fee plan has no billable components");

    const { data: inv, error } = await supabase
      .from("invoices")
      .insert({
        // Empty = trg_invoice_number assigns the next INV-YYMM-NNNNN (same as student.functions.ts).
        invoice_number: "",
        tenant_id: alloc.tenant_id,
        property_id: alloc.property_id,
        student_id: alloc.student_id,
        allocation_id: data.allocation_id,
        fee_plan_id: alloc.fee_plan_id,
        billing_period_start: data.billing_period_start,
        billing_period_end: data.billing_period_end,
        issue_date: new Date().toISOString().slice(0, 10),
        due_date: data.due_date,
        status: "ISSUED",
        subtotal_paise: subtotal,
        discount_paise: 0,
        tax_paise: tax,
        late_fee_paise: 0,
        total_paise: subtotal + tax,
        paid_paise: 0,
        refunded_paise: 0,
        balance_paise: subtotal + tax,
        issued_at: new Date().toISOString(),
        notes: data.notes || null,
        created_by: userId,
      })
      .select("id, invoice_number")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new Error("An invoice for this allocation + billing period already exists");
      }
      throw new Error(error.message);
    }
    return { invoice_id: inv.id, invoice_number: inv.invoice_number };
  });

/**
 * Edit (VCEDX) — restricted to due_date/notes. "Issued invoices are never
 * silently edited" (CLAUDE.md money rules): amount corrections go through
 * void + reissue, not a raw UPDATE here.
 */
export const editInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => editInvoiceSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase } = context;
    const { data: inv, error: iErr } = await supabase
      .from("invoices")
      .select("status")
      .eq("id", data.invoice_id)
      .single();
    if (iErr || !inv) throw new Error("Invoice not found");
    if (["VOID", "REFUNDED"].includes(inv.status)) {
      throw new Error(`Cannot edit a ${inv.status.toLowerCase()} invoice`);
    }
    const { error } = await supabase
      .from("invoices")
      .update({ due_date: data.due_date, notes: data.notes || null })
      .eq("id", data.invoice_id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

const voidSchema = z.object({
  invoice_id: z.string().uuid(),
  reason: z.string().trim().min(3).max(500),
});
export const voidInvoice = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => voidSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase
      .from("invoices")
      .update({
        status: "VOID",
        voided_at: new Date().toISOString(),
        voided_by: userId,
        void_reason: data.reason,
      })
      .eq("id", data.invoice_id);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });
