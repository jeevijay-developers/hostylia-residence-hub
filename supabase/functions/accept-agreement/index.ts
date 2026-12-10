// B4 (Mobile v2 backend contract): accept-agreement.
//
// POST { agreement_id, document_hash }
//   -> 200 { ok: true, already_signed, allocation_status,
//            invoice: { status: "created"|"exists"|"skipped"|"failed", invoice_id } }
//   -> { ok: false, code, error } with 403 AGREEMENT_FORBIDDEN, 404 AGREEMENT_NOT_FOUND,
//      409 AGREEMENT_NOT_SIGNABLE, plus the common codes.
//
// Ports web acceptAgreementClickwrap + generateFirstInvoiceForAllocation
// (src/lib/student.functions.ts). Keep both in step. Differences, all from the contract:
//   * the caller must be the agreement's student (students.profile_id = uid) before anything is written;
//   * an agreement already SIGNED by the caller is idempotent: no second update, the allocation advance is
//     re-run (it is idempotent) and the first invoice is looked up instead of re-created. If ANY non-draft
//     invoice was ever issued for the allocation (VOID / deleted included) nothing is generated
//     (invoice.status "exists" with the live first invoice, else "skipped"), so a repeated tap never
//     re-creates a first invoice an admin voided. Only when none exists at all (the first call signed but
//     stopped before billing) is it generated now. (Web regenerates unconditionally.)
//   * an update that RLS silently skips (0 rows) is an error here, not a silent success;
//   * the invoice dates are computed in the PROPERTY timezone (D6); web uses server UTC.
//
// Clients: the signature update and advance_allocation_after_signing run with the CALLER's JWT, so the
// "agreements student sign" policy and fn_agreements_guard_self_update stay the boundary. The service
// role is used for the ownership pre-check (read-only), the allocation status read, and the first
// invoice (students have no fee_plan_components SELECT or invoices INSERT policy) — where web uses it.
//
// verify_jwt = true (default; no config.toml entry).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  checkRateLimit,
  clientIp,
  fail,
  GENERIC_ERROR,
  getCaller,
  ok,
  readJsonBody,
  SIGN_IN_AGAIN,
  validationFailed,
} from "../_shared/http.ts";

const RATE_LIMIT = 10;
const RATE_WINDOW_SECONDS = 600;
const DEFAULT_TIMEZONE = "Asia/Kolkata";
const PENDING_STATUSES = ["DRAFT", "SENT", "VIEWED"];
/** Same text web writes; also how the first invoice is recognised on an idempotent retry. */
const FIRST_INVOICE_NOTE = "Security deposit + first month, generated on agreement acceptance.";

/** Web clickConsentSchema. */
const requestSchema = z.object({
  agreement_id: z.string().uuid(),
  document_hash: z.string().min(8).max(200),
});

type InvoiceOutcome = {
  status: "created" | "exists" | "skipped" | "failed";
  invoice_id: string | null;
};

/** Calendar date (YYYY-MM-DD parts) of `at` in `timeZone`; falls back to Asia/Kolkata. */
function localDateParts(at: Date, timeZone: string | null | undefined) {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return { year: get("year"), month: get("month"), day: get("day") };
  };
  try {
    return read(timeZone?.trim() || DEFAULT_TIMEZONE);
  } catch {
    return read(DEFAULT_TIMEZONE);
  }
}

/** YYYY-MM-DD of a (possibly overflowing) civil date, via UTC arithmetic. */
function isoDate(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

type PriorInvoices =
  | { kind: "none" }
  | { kind: "live"; invoice_id: string }
  | { kind: "retired" }
  | { kind: "unknown" };

/**
 * Already-signed path: what billing exists for the allocation. Any non-draft invoice ever issued for it
 * (VOID and soft-deleted included) means the first invoice was generated at some point, so it is never
 * generated again from a repeated "accept" (an admin may have voided it on purpose). Only when there is
 * none at all (the first call signed but stopped before the invoice) is it generated now.
 */
async function findPriorInvoices(
  admin: SupabaseClient,
  allocationId: string,
): Promise<PriorInvoices> {
  const { data, error } = await admin
    .from("invoices")
    .select("id, status, notes, deleted_at")
    .eq("allocation_id", allocationId)
    .neq("status", "DRAFT")
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) {
    console.error("[accept-agreement] prior invoice lookup failed", allocationId, error.message);
    return { kind: "unknown" };
  }
  const rows = (data ?? []) as Array<{
    id: string;
    status: string;
    notes: string | null;
    deleted_at: string | null;
  }>;
  if (rows.length === 0) return { kind: "none" };
  const live = rows.find(
    (r) => r.notes === FIRST_INVOICE_NOTE && r.status !== "VOID" && r.deleted_at === null,
  );
  return live ? { kind: "live", invoice_id: String(live.id) } : { kind: "retired" };
}

/**
 * Web generateFirstInvoiceForAllocation, with property-timezone dates. Deposit (the allocation's own
 * deposit_snapshot_paise) + the fee plan's active RENT/MESS/MAINTENANCE/OTHER components, all paise.
 * Idempotent through uniq_invoices_alloc_period. Never throws.
 */
async function generateFirstInvoice(
  admin: SupabaseClient,
  allocationId: string,
): Promise<InvoiceOutcome> {
  try {
    const { data: alloc, error: aErr } = await admin
      .from("allocations")
      .select("tenant_id, property_id, student_id, fee_plan_id, deposit_snapshot_paise")
      .eq("id", allocationId)
      .single();
    if (aErr || !alloc) throw new Error(aErr?.message ?? "allocation not found");
    if (!alloc.fee_plan_id) return { status: "skipped", invoice_id: null };
    const feePlanId = String(alloc.fee_plan_id);

    const { data: plan } = await admin
      .from("fee_plans")
      .select("grace_period_days")
      .eq("id", feePlanId)
      .single();

    const { data: comps, error: cErr } = await admin
      .from("fee_plan_components")
      .select("amount_paise, is_taxable, tax_rate_basis_points")
      .eq("fee_plan_id", feePlanId)
      .eq("is_active", true)
      .in("component_type", ["RENT", "MESS", "MAINTENANCE", "OTHER"]);
    if (cErr) throw new Error(cErr.message);

    let subtotal = Number(alloc.deposit_snapshot_paise ?? 0);
    let tax = 0;
    for (const c of comps ?? []) {
      const amount = Number(c.amount_paise);
      subtotal += amount;
      if (c.is_taxable) tax += Math.floor((amount * Number(c.tax_rate_basis_points)) / 10000);
    }
    if (subtotal <= 0) return { status: "skipped", invoice_id: null };

    const { data: property } = await admin
      .from("properties")
      .select("timezone")
      .eq("id", alloc.property_id)
      .maybeSingle();
    const now = new Date();
    const today = localDateParts(now, property?.timezone ? String(property.timezone) : null);
    const graceDays = Number(plan?.grace_period_days ?? 0);
    const periodStart = isoDate(today.year, today.month, 1);
    const periodEnd = isoDate(today.year, today.month + 1, 0);
    const issueDate = isoDate(today.year, today.month, today.day);
    const dueDate = isoDate(today.year, today.month, today.day + graceDays);

    const { data: inserted, error } = await admin
      .from("invoices")
      .insert({
        invoice_number: "",
        tenant_id: alloc.tenant_id,
        property_id: alloc.property_id,
        student_id: alloc.student_id,
        allocation_id: allocationId,
        fee_plan_id: feePlanId,
        billing_period_start: periodStart,
        billing_period_end: periodEnd,
        issue_date: issueDate,
        due_date: dueDate,
        status: "ISSUED",
        subtotal_paise: subtotal,
        discount_paise: 0,
        tax_paise: tax,
        late_fee_paise: 0,
        total_paise: subtotal + tax,
        paid_paise: 0,
        refunded_paise: 0,
        balance_paise: subtotal + tax,
        issued_at: now.toISOString(),
        notes: FIRST_INVOICE_NOTE,
      })
      .select("id")
      .single();
    if (error) {
      // 23505 on uniq_invoices_alloc_period: already generated for this period.
      if (error.code === "23505") {
        const { data: existing } = await admin
          .from("invoices")
          .select("id")
          .eq("allocation_id", allocationId)
          .eq("billing_period_start", periodStart)
          .eq("billing_period_end", periodEnd)
          .eq("fee_plan_id", feePlanId)
          .neq("status", "VOID")
          .is("deleted_at", null)
          .limit(1);
        return { status: "exists", invoice_id: existing?.[0]?.id ? String(existing[0].id) : null };
      }
      throw new Error(error.message);
    }
    return { status: "created", invoice_id: inserted?.id ? String(inserted.id) : null };
  } catch (e) {
    console.error(
      "[accept-agreement] first invoice generation failed",
      allocationId,
      e instanceof Error ? e.message : e,
    );
    return { status: "failed", invoice_id: null };
  }
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "Use POST", cors);

  try {
    const caller = await getCaller(req);
    if (!caller) return fail(401, "UNAUTHORIZED", SIGN_IN_AGAIN, cors);
    const userId = caller.user.id;

    const raw = await readJsonBody(req);
    if (raw === null) return validationFailed("Request body must be JSON", cors);
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) return validationFailed("Invalid request", cors, parsed.error);
    const input = parsed.data;

    const admin = adminClient();
    const limit = await checkRateLimit(
      admin,
      `accept-agreement:${userId}`,
      RATE_LIMIT,
      RATE_WINDOW_SECONDS,
    );
    if (limit === "error") return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    if (limit === "limited") {
      return fail(
        429,
        "RATE_LIMITED",
        "Too many attempts. Wait a few minutes and try again.",
        cors,
      );
    }

    const { data: agreement, error: agErr } = await admin
      .from("agreements")
      .select("id, student_id, allocation_id, status, signed_by_user_id")
      .eq("id", input.agreement_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (agErr) {
      console.error("[accept-agreement] agreement read failed", agErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
    if (!agreement) return fail(404, "AGREEMENT_NOT_FOUND", "Agreement not found", cors);

    const { data: student, error: stErr } = await admin
      .from("students")
      .select("profile_id")
      .eq("id", agreement.student_id)
      .is("deleted_at", null)
      .maybeSingle();
    if (stErr) {
      console.error("[accept-agreement] student read failed", stErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
    if (!student || student.profile_id !== userId) {
      return fail(403, "AGREEMENT_FORBIDDEN", "You can only sign your own agreement", cors);
    }

    const notSignable = () =>
      fail(409, "AGREEMENT_NOT_SIGNABLE", "This agreement can no longer be signed", cors);

    let alreadySigned = false;
    if (agreement.status === "SIGNED") {
      if (agreement.signed_by_user_id !== userId) return notSignable();
      alreadySigned = true;
    } else if (!PENDING_STATUSES.includes(String(agreement.status))) {
      return notSignable();
    }

    if (!alreadySigned) {
      const nowIso = new Date().toISOString();
      const { data: signedRows, error: signErr } = await caller.client
        .from("agreements")
        .update({
          status: "SIGNED",
          signed_at: nowIso,
          signed_by_user_id: userId,
          signature_method: "CLICK_CONSENT",
          signature_evidence: {
            accepted_at: nowIso,
            ip_address: clientIp(req) ?? "unknown",
            user_agent: req.headers.get("user-agent") || "unknown",
            document_hash: input.document_hash,
            channel: "mobile",
            app_version: req.headers.get("x-app-version")?.trim().slice(0, 50) || null,
          },
        })
        .eq("id", input.agreement_id)
        .in("status", PENDING_STATUSES)
        .select("id");
      if (signErr) {
        if (/may only sign a pending agreement/i.test(signErr.message)) return notSignable();
        console.error("[accept-agreement] sign failed", signErr.code, signErr.message);
        return fail(500, "INTERNAL", GENERIC_ERROR, cors);
      }
      if (!signedRows || signedRows.length === 0) {
        // Either signed concurrently (a double tap) or RLS refused the update
        // (can_student_edit_profile: the student_profile_edit permission is off).
        const { data: current } = await admin
          .from("agreements")
          .select("status, signed_by_user_id")
          .eq("id", input.agreement_id)
          .maybeSingle();
        if (current?.status === "SIGNED" && current.signed_by_user_id === userId) {
          alreadySigned = true;
        } else if (current && !PENDING_STATUSES.includes(String(current.status))) {
          return notSignable();
        } else {
          return fail(
            403,
            "AGREEMENT_FORBIDDEN",
            "You are not allowed to sign this agreement",
            cors,
          );
        }
      }
    }

    let allocationStatus: string | null = null;
    let invoice: InvoiceOutcome = { status: "skipped", invoice_id: null };
    if (agreement.allocation_id) {
      const allocationId = String(agreement.allocation_id);
      // Students have no allocations write policy: SECURITY DEFINER RPC, with the caller's JWT.
      const { error: advErr } = await caller.client.rpc("advance_allocation_after_signing", {
        p_agreement_id: input.agreement_id,
      });
      if (advErr) {
        // The signature is stored; a retry takes the already-signed path and re-runs this step.
        console.error("[accept-agreement] advance_allocation_after_signing failed", advErr.message);
        return fail(500, "INTERNAL", GENERIC_ERROR, cors);
      }

      const { data: alloc } = await admin
        .from("allocations")
        .select("status")
        .eq("id", allocationId)
        .maybeSingle();
      allocationStatus = alloc?.status ? String(alloc.status) : null;

      if (!alreadySigned) {
        invoice = await generateFirstInvoice(admin, allocationId);
      } else {
        const prior = await findPriorInvoices(admin, allocationId);
        if (prior.kind === "live") invoice = { status: "exists", invoice_id: prior.invoice_id };
        else if (prior.kind === "retired") invoice = { status: "skipped", invoice_id: null };
        else if (prior.kind === "unknown") invoice = { status: "failed", invoice_id: null };
        else invoice = await generateFirstInvoice(admin, allocationId);
      }
    }

    return ok(
      { already_signed: alreadySigned, allocation_status: allocationStatus, invoice },
      cors,
    );
  } catch (e) {
    console.error("[accept-agreement] unhandled", e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
});
