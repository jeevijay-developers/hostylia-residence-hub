import { fullDate } from "@/lib/property-finance";

/** Friendly invoice status labels (stored values are unchanged). Matches INVOICE_FILTER_OPTIONS. */
export const INVOICE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED: "Payment pending",
  PARTIALLY_PAID: "Partially paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  VOID: "Cancelled",
  PARTIALLY_REFUNDED: "Partially refunded",
  REFUNDED: "Refunded",
};

/** Issued invoices can still have their due date / notes corrected, or be voided. */
export function isInvoiceEditable(row: { status: string }) {
  return !["VOID", "REFUNDED"].includes(row.status);
}

/** Statuses record_manual_payment accepts a payment against. */
export const PAYABLE_INVOICE_STATUSES = ["ISSUED", "PARTIALLY_PAID", "OVERDUE"];

/** A payment can be recorded: payable status and something still owed. */
export function isInvoicePayable(row: { status: string; balance_paise: number }) {
  return PAYABLE_INVOICE_STATUSES.includes(row.status) && row.balance_paise > 0;
}

/** "Room 101 · Bed A", or null when the invoice isn't tied to a bed. */
export function invoiceRoomBed(row: {
  allocations?: { rooms: { room_number: string } | null; beds: { code: string } | null } | null;
}) {
  const room = row.allocations?.rooms?.room_number;
  const bed = row.allocations?.beds?.code;
  return (
    [room ? `Room ${room}` : null, bed ? `Bed ${bed}` : null].filter(Boolean).join(" · ") || null
  );
}

/** "01 Nov – 30 Nov 2026" (or "—" for an invoice without a billing period). */
export function billingPeriodLabel(start?: string | null, end?: string | null) {
  if (!start || !end) return "—";
  const s = fullDate(start);
  const e = fullDate(end);
  // Drop the repeated year: "01 Nov – 30 Nov 2026".
  return s.slice(-4) === e.slice(-4) ? `${s.slice(0, -5)} – ${e}` : `${s} – ${e}`;
}
