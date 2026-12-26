import { z } from "zod";

export const billingFrequencyEnum = z.enum([
  "MONTHLY",
  "QUARTERLY",
  "HALF_YEARLY",
  "YEARLY",
  "ONE_TIME",
  "CUSTOM",
]);
export const componentTypeEnum = z.enum([
  "RENT",
  "MESS",
  "DEPOSIT",
  "MAINTENANCE",
  "ONE_TIME",
  "LATE_FEE",
  "OTHER",
]);
export const paymentModeEnum = z.enum([
  "UPI",
  "CARD",
  "NETBANKING",
  "CASH",
  "CHEQUE",
  "BANK_TRANSFER",
  "OTHER",
]);
export const refundModeEnum = z.enum(["ORIGINAL_METHOD", "BANK_TRANSFER", "CASH", "OTHER"]);

export const feePlanComponentSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(80),
    component_type: componentTypeEnum,
    amount_paise: z.number().int().min(0),
    // Zero-amount components are invalid by default — they're almost always
    // a forgotten amount rather than a deliberate free line item. This flag
    // is the explicit opt-in and is persisted (fee_plan_components.allow_zero_amount)
    // so re-editing a legitimately-zero component doesn't immediately fail
    // validation again.
    allow_zero_amount: z.boolean().default(false),
    is_refundable: z.boolean().default(false),
    is_taxable: z.boolean().default(false),
    tax_rate_basis_points: z.number().int().min(0).max(10000).default(0),
  })
  .refine((c) => c.allow_zero_amount || c.amount_paise > 0, {
    message:
      'Amount must be greater than 0 — enable "Allow zero amount" for an intentional zero-charge component',
    path: ["amount_paise"],
  });

export const feePlanFormSchema = z.object({
  id: z.string().uuid().optional(),
  property_id: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(40),
  billing_frequency: billingFrequencyEnum,
  due_day: z.number().int().min(1).max(28),
  grace_period_days: z.number().int().min(0).max(30).default(0),
  late_fee_type: z.enum(["NONE", "FIXED", "PERCENTAGE"]).default("NONE"),
  late_fee_value: z.number().int().min(0).default(0),
  effective_from: z.string().date(),
  effective_until: z.string().date().optional().or(z.literal("")),
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE", "ARCHIVED"]).default("DRAFT"),
  components: z.array(feePlanComponentSchema).min(1),
});
export type FeePlanFormInput = z.infer<typeof feePlanFormSchema>;

export const recordPaymentSchema = z.object({
  invoice_id: z.string().uuid(),
  mode: z.enum(["CASH", "CHEQUE", "BANK_TRANSFER", "UPI", "OTHER"]),
  amount_paise: z.number().int().min(1),
  offline_reference: z.string().trim().max(120).optional().or(z.literal("")),
  cheque_date: z.string().date().optional().or(z.literal("")),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
  // One key per payment intent (the dialog keeps it until success or a changed form), so a
  // double click or a retried request is replayed by fn_record_cash_payment, not recorded twice.
  idempotency_key: z.string().uuid().optional(),
});
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const initiateRefundSchema = z.object({
  payment_id: z.string().uuid(),
  amount_paise: z.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
  mode: refundModeEnum,
  // Move-out deposit refunds: tie the refund to the allocation so the DB guards
  // (fn_refunds_guard_deposit) cap it at the real ledger balance and route it
  // through Warden clearance -> Admin approval -> processing.
  allocation_id: z.string().uuid().optional(),
  requires_deposit_clearance: z.boolean().optional(),
  // One key per user intent (useIntentKey): a double submit or a retry after a lost response is
  // answered with the refund the first attempt created (B24 refunds.client_request_id).
  client_request_id: z.string().uuid().optional(),
});

export const approveRefundSchema = z.object({
  refund_id: z.string().uuid(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  // Mandatory for both decisions (B21): fn_approve_refund rejects a reason shorter than 3 chars.
  reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500),
});

export const createPaymentOrderSchema = z.object({
  invoice_id: z.string().uuid(),
});

/** What easebuzz-create-order returns for a real (non-simulated) checkout. */
export const easebuzzOrderSchema = z.object({
  access_key: z.string().min(1),
  key: z.string().min(1),
  env: z.enum(["test", "prod"]),
  /** Easebuzz hosted payment page for this checkout; the browser may be sent there. */
  pay_url: z.string().regex(/^https:\/\/(test)?pay\.easebuzz\.in\//),
  txnid: z.string().min(1),
  amount_paise: z.number().int().positive(),
  currency: z.string().default("INR"),
  payment_order_id: z.string().uuid(),
});
export type EasebuzzOrder = z.infer<typeof easebuzzOrderSchema>;

/** Simulation mode: a `provider='simulated'` payment was recorded, no real money moved. */
export const simulatedPaymentSchema = z.object({
  simulated: z.literal(true),
  payment_id: z.string().uuid(),
  payment_number: z.string(),
  amount_paise: z.number().int(),
  currency: z.string().default("INR"),
});

/** Why a checkout was refused. Same codes as the mobile app (`fees.pay.errors.*`). */
export const payErrorCodeSchema = z.enum([
  "kyc",
  "forbidden",
  "paid",
  "rateLimited",
  "unavailable",
  "notFound",
  "phone",
  "confirming",
  "notPayable",
  "generic",
]);
export type PayErrorCode = z.infer<typeof payErrorCodeSchema>;

export const reconcilePaymentOrderSchema = z.object({
  payment_order_id: z.string().uuid(),
});

/** easebuzz-reconcile's answer. "paid" = our payments row exists now, never proof on its own. */
export const reconcileAnswerSchema = z.object({
  state: z.enum(["paid", "pending", "failed"]),
});
export type ReconcileState = z.infer<typeof reconcileAnswerSchema>["state"];

export const createInvoiceSchema = z.object({
  allocation_id: z.string().uuid(),
  billing_period_start: z.string().date(),
  billing_period_end: z.string().date(),
  due_date: z.string().date(),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
});
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

// Issued invoices are never silently edited (CLAUDE.md money rules) — only
// due_date/notes are correctable here; amounts require void + reissue.
export const editInvoiceSchema = z.object({
  invoice_id: z.string().uuid(),
  due_date: z.string().date(),
  notes: z.string().trim().max(500).optional().or(z.literal("")),
});
export type EditInvoiceInput = z.infer<typeof editInvoiceSchema>;
