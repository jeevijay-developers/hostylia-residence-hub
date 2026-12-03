import type { TFunction } from "i18next";

import {
  feeCategory,
  invoiceStatusPresentation,
  paymentModeLabel,
  paymentStatusPresentation,
  type StatusPresentation,
  type StudentInvoiceRow,
} from "@/components/student/fees/fee-status";

/**
 * Student invoice status presentation (tone + icon, same rules as the student
 * Fees screen) with a translated label.
 */
export function parentInvoiceStatus(
  row: StudentInvoiceRow,
  today: string,
  t: TFunction,
): StatusPresentation {
  const base = invoiceStatusPresentation(row, today);
  const category = feeCategory(row, today);
  let key: string;
  if (category === "void") key = "cancelled";
  else if (category === "overdue") key = "overdue";
  else if (category === "pending")
    key = row.status === "PARTIALLY_PAID" ? "partiallyPaid" : "pending";
  else if (row.status === "REFUNDED") key = "refunded";
  else if (row.status === "PARTIALLY_REFUNDED") key = "partiallyRefunded";
  else key = "paid";
  return {
    ...base,
    label: t(`parent.payments.invoiceStatus.${key}`, { defaultValue: base.label }),
  };
}

/** Payment status pill with a translated label (falls back to the shared English label). */
export function parentPaymentStatus(status: string, t: TFunction): StatusPresentation {
  const base = paymentStatusPresentation(status);
  return {
    ...base,
    label: t(`parent.payments.paymentStatus.${status}`, { defaultValue: base.label }),
  };
}

/** Payment mode ("UPI", "Cash") with a translated label. */
export function parentPaymentMode(mode: string, t: TFunction): string {
  return t(`parent.payments.mode.${mode}`, { defaultValue: paymentModeLabel(mode) });
}
