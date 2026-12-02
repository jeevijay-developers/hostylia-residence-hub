import type { z } from "zod";

import { billingFrequencyEnum, type componentTypeEnum } from "@/schemas/finance";

type BillingFrequency = z.infer<typeof billingFrequencyEnum>;
type ComponentType = z.infer<typeof componentTypeEnum>;

/** Friendly labels for fee-plan enums (stored values are unchanged). */
export const BILLING_FREQUENCY_LABEL: Record<BillingFrequency, string> = {
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  HALF_YEARLY: "Half-yearly",
  YEARLY: "Yearly",
  ONE_TIME: "One-time",
  CUSTOM: "Custom",
};

export const COMPONENT_TYPE_LABEL: Record<ComponentType, string> = {
  RENT: "Rent",
  MESS: "Mess",
  DEPOSIT: "Deposit",
  MAINTENANCE: "Maintenance",
  ONE_TIME: "One-time",
  LATE_FEE: "Late fee",
  OTHER: "Other",
};

export const FEE_PLAN_STATUS_LABEL: Record<"DRAFT" | "ACTIVE" | "INACTIVE" | "ARCHIVED", string> = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  ARCHIVED: "Archived",
};

/**
 * Component types every invoice bills — the same list fn_generate_invoices and
 * createManualInvoice roll up. Deposit, one-time and late-fee components are not
 * part of the recurring invoice total.
 */
export const BILLED_COMPONENT_TYPES: readonly ComponentType[] = [
  "RENT",
  "MESS",
  "MAINTENANCE",
  "OTHER",
];

export function billingFrequencyLabel(value: string): string {
  const parsed = billingFrequencyEnum.safeParse(value);
  return parsed.success ? BILLING_FREQUENCY_LABEL[parsed.data] : value;
}

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th", 22 -> "22nd". */
export function ordinalDay(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}
