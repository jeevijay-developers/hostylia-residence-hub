import {
  AlertCircle,
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  Undo2,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";
import { IST_TIME_ZONE } from "@/lib/ist";
import { INVOICE_STATUS_LABEL } from "@/lib/invoice-display";
import { PAYMENT_STATUS_LABEL, type PaymentStatus } from "@/lib/finance";
import { humanize } from "@/lib/property-finance";

/** Row shape of the shared `["student-invoices", studentId]` query (Home shares this cache entry). */
export interface StudentInvoiceRow {
  id: string;
  invoice_number: string;
  due_date: string;
  status: string;
  total_paise: number;
  balance_paise: number;
}

export type FeeFilter = "all" | "paid" | "pending" | "overdue";

/** Where an invoice sits on the Fees screen. "void" only appears under All Fees. */
export type FeeCategory = "paid" | "pending" | "overdue" | "void";

const istDateFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today's IST calendar date, "YYYY-MM-DD" — the clock the daily OVERDUE job uses. */
export function istToday(now: Date = new Date()): string {
  return istDateFmt.format(now);
}

const dayFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "4 Oct 2026" for a "YYYY-MM-DD" date or an ISO timestamp (timestamps read on the IST calendar). */
export function formatFeeDate(value: string | null | undefined): string {
  if (!value) return "—";
  const iso = value.length > 10 ? istDateFmt.format(new Date(value)) : value;
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "—" : dayFmt.format(d);
}

const monthLabel = (date: string, month: "long" | "short") =>
  new Intl.DateTimeFormat("en-IN", { month, year: "numeric", timeZone: "UTC" }).format(
    new Date(`${date.slice(0, 10)}T12:00:00Z`),
  );

/**
 * The billing period as a month ("December 2026"), or a month range across months
 * ("Dec 2026 – Feb 2027"). Null without a billing period.
 */
export function invoicePeriodLabel(start: string | null, end: string | null): string | null {
  if (!start) return null;
  if (!end || end.slice(0, 7) === start.slice(0, 7)) return monthLabel(start, "long");
  return `${monthLabel(start, "short")} – ${monthLabel(end, "short")}`;
}

/**
 * Something is still owed: any non-cancelled invoice with a balance. Same rule as
 * the Home "Fees due" card so the two totals always agree.
 */
export function isOutstanding(row: Pick<StudentInvoiceRow, "status" | "balance_paise">): boolean {
  return row.status !== "VOID" && row.balance_paise > 0;
}

/**
 * Overdue = still owed AND (already flagged OVERDUE by the daily job, or its due
 * date has passed on the IST calendar — the job may not have run yet today).
 * Same "due < today" rule as the property Finance tab's overdue figure.
 */
export function isOverdue(row: StudentInvoiceRow, today: string = istToday()): boolean {
  if (!isOutstanding(row)) return false;
  return row.status === "OVERDUE" || row.due_date.slice(0, 10) < today;
}

export function feeCategory(row: StudentInvoiceRow, today: string = istToday()): FeeCategory {
  if (row.status === "VOID") return "void";
  if (isOverdue(row, today)) return "overdue";
  if (isOutstanding(row)) return "pending";
  return "paid";
}

/** Whether an invoice shows under a SegmentedTabs filter. */
export function matchesFilter(row: StudentInvoiceRow, filter: FeeFilter, today: string): boolean {
  if (filter === "all") return true;
  return feeCategory(row, today) === filter;
}

export interface StatusPresentation {
  label: string;
  tone: StudentTone;
  icon: LucideIcon;
}

/** Friendly status pill (colour + icon + text) for one invoice. */
export function invoiceStatusPresentation(
  row: StudentInvoiceRow,
  today: string = istToday(),
): StatusPresentation {
  const category = feeCategory(row, today);
  if (category === "void") return { label: "Cancelled", tone: "muted", icon: Ban };
  if (category === "overdue") return { label: "Overdue", tone: "danger", icon: AlertCircle };
  if (category === "pending") {
    if (row.status === "PARTIALLY_PAID") {
      return { label: "Partially paid", tone: "warning", icon: CircleDashed };
    }
    return { label: "Payment pending", tone: "info", icon: Clock };
  }
  if (row.status === "REFUNDED") return { label: "Refunded", tone: "muted", icon: Undo2 };
  if (row.status === "PARTIALLY_REFUNDED") {
    return { label: "Partially refunded", tone: "info", icon: Undo2 };
  }
  return {
    label: row.status === "PAID" ? "Paid" : (INVOICE_STATUS_LABEL[row.status] ?? "Paid"),
    tone: "success",
    icon: CircleCheck,
  };
}

/** Tile / surface tone for an invoice row: danger overdue, success paid, warning/info pending. */
export function invoiceRowTone(row: StudentInvoiceRow, today: string = istToday()): StudentTone {
  return invoiceStatusPresentation(row, today).tone;
}

const PAYMENT_TONE: Record<PaymentStatus, StatusPresentation> = {
  CREATED: { label: PAYMENT_STATUS_LABEL.CREATED, tone: "muted", icon: Clock },
  PENDING: { label: PAYMENT_STATUS_LABEL.PENDING, tone: "warning", icon: Clock },
  AUTHORIZED: { label: PAYMENT_STATUS_LABEL.AUTHORIZED, tone: "info", icon: Clock },
  CAPTURED: { label: PAYMENT_STATUS_LABEL.CAPTURED, tone: "success", icon: CircleCheck },
  FAILED: { label: PAYMENT_STATUS_LABEL.FAILED, tone: "danger", icon: XCircle },
  CANCELLED: { label: PAYMENT_STATUS_LABEL.CANCELLED, tone: "muted", icon: Ban },
  PARTIALLY_REFUNDED: {
    label: PAYMENT_STATUS_LABEL.PARTIALLY_REFUNDED,
    tone: "info",
    icon: Undo2,
  },
  REFUNDED: { label: PAYMENT_STATUS_LABEL.REFUNDED, tone: "muted", icon: Undo2 },
};

function isPaymentStatus(value: string): value is PaymentStatus {
  return value in PAYMENT_TONE;
}

export function paymentStatusPresentation(status: string): StatusPresentation {
  return isPaymentStatus(status)
    ? PAYMENT_TONE[status]
    : { label: humanize(status), tone: "muted", icon: Clock };
}

/** Payment statuses that count as money received (a receipt exists for them). */
export const RECEIVED_PAYMENT_STATUSES = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"];

const MODE_LABEL: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  CARD: "Card",
  NETBANKING: "Net banking",
  ONLINE: "Online",
  OTHER: "Other",
};

export function paymentModeLabel(mode: string): string {
  return MODE_LABEL[mode] ?? humanize(mode);
}
