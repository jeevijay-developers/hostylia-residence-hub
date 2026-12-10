import { linkOptions, type LinkProps } from "@tanstack/react-router";
import {
  BarChart3,
  FileText,
  HandCoins,
  ReceiptIndianRupee,
  Wallet,
  type LucideIcon,
} from "lucide-react";

/**
 * Which app section the shared Finance workspace (src/components/hostel/finance/*)
 * is rendered in. It decides where links go (Admin vs Warden routes) and which
 * cards and actions are offered. UI gating only: every read is RLS-scoped to the
 * caller's own session, every action's server function / RPC re-checks the
 * caller's permissions, and RLS is the real boundary.
 */
export type FinanceArea = "admin" | "warden";

/**
 * What the signed-in staff member may see and do in the Finance workspace. A card
 * or KPI whose data the caller cannot read is hidden — never rendered as ₹0 from
 * an RLS-emptied result.
 */
export interface FinancePermissions {
  /** Collections (MTD) KPI + payment trend. payments RLS: can_view_payments (payments_view). */
  canViewCollections: boolean;
  /**
   * Collections by fee plan. Payments joined to the paid invoice's fee plan, so
   * payments_view + invoices_view + fee_plans_view — without the last two every
   * slice would read as "Manual invoices".
   */
  canViewCollectionBreakdown: boolean;
  /** Pending dues / Due this week KPIs + Outstanding dues. invoices RLS: can_view_invoices (invoices_view). */
  canViewDues: boolean;
  /** Payments in Recent transactions and its payment history. payments_view. */
  canViewPayments: boolean;
  /** Refunds (MTD) KPI + refunds in Recent transactions. refunds RLS: can_manage_refunds (refunds). */
  canViewRefunds: boolean;
  /** Record payment. record_manual_payment: can_create_payments (payments_create); the form lists open invoices (invoices_view). */
  canRecordPayment: boolean;
  /** Create invoice. can_create_invoices (invoices_create) — only where a route hosts the form. */
  canCreateInvoice: boolean;
  /** Refund request. initiateRefund reads the payment (payments_view) and inserts the refund (refunds). */
  canRequestRefund: boolean;
  /** Fee plans page. fee_plans RLS: can_view_fee_plans (fee_plans_view). */
  canViewFeePlans: boolean;
  /**
   * Revenue & collections / aging summary — a finance report. /warden/revenue is guarded on
   * payments_view, which is never a Warden key, so it is always false for a Warden.
   */
  canViewRevenue: boolean;
  /** Open a resident's profile from a row. students_view (always true for Admin). */
  canOpenStudents: boolean;
}

/** Hostel Admin: every Finance card and action (each still re-checked server-side). */
export const ADMIN_FINANCE_PERMISSIONS: FinancePermissions = {
  canViewCollections: true,
  canViewCollectionBreakdown: true,
  canViewDues: true,
  canViewPayments: true,
  canViewRefunds: true,
  canRecordPayment: true,
  canCreateInvoice: true,
  canRequestRefund: true,
  canViewFeePlans: true,
  canViewRevenue: true,
  canOpenStudents: true,
};

/**
 * Finance keys a Warden can hold (PRM1 + owner decision 2026-12-09): only the optional Cash
 * collection pair — "View dues" (invoices_view) and "Collect" (payments_create, which requires
 * invoices_view). Both are off by default. Fee plans, payment history / deposit ledger, invoice
 * writes, refunds and finance reports are never Warden keys (the database rejects storing them).
 */
export const WARDEN_FINANCE_KEYS = ["invoices_view", "payments_create"] as const;

/**
 * A Warden's Finance permissions from their effective permission keys
 * (`useWardenPermissions().can`, which mirrors has_finance_permission /
 * has_role_permission — see warden-permissions.ts). With Cash collection on, a Warden sees dues and
 * records payments, nothing else: payments_view / fee_plans_view / refunds are not Warden keys, so
 * those flags are always false, and revenue / collection reports are finance reports a Warden never
 * gets. Refund approval stays Hostel-Admin-only (maker-checker) and is not offered here at all.
 */
export function wardenFinancePermissions(can: (key: string) => boolean): FinancePermissions {
  const payments = can("payments_view");
  const invoices = can("invoices_view");
  const feePlans = can("fee_plans_view");
  const refunds = can("refunds");
  return {
    canViewCollections: payments,
    canViewCollectionBreakdown: false,
    canViewDues: invoices,
    canViewPayments: payments,
    canViewRefunds: refunds,
    // Cash collection: "Collect" + "View dues" (the form lists the open invoices). No payments_view.
    canRecordPayment: can("payments_create") && invoices,
    // No Warden route hosts the Create invoice form (financeCreateInvoiceLink is null).
    canCreateInvoice: false,
    canRequestRefund: refunds && payments,
    canViewFeePlans: feePlans,
    canViewRevenue: false,
    canOpenStudents: can("students_view"),
  };
}

/** True when a Warden has any Finance key, i.e. "View dues" (Collect requires it). */
export function wardenHasAnyFinance(can: (key: string) => boolean): boolean {
  return WARDEN_FINANCE_KEYS.some((k) => can(k));
}

/* ------------------------------------------------------------------ links */

/** The invoice list with its Create invoice dialog open, or null where no route offers it. */
export function financeCreateInvoiceLink(area: FinanceArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/finance/invoices", search: { create: true } })
    : null;
}

/** Revenue & collections summary (plus refund approvals on the Admin page). */
export function financeOverviewLink(area: FinanceArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/finance/pnl" })
    : linkOptions({ to: "/warden/revenue" });
}

/** Fee plans. */
export function financeFeePlansLink(area: FinanceArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/finance/fee-plans" })
    : linkOptions({ to: "/warden/fee-plans" });
}

/**
 * Where "Aging report" goes: Admin's reports page (DSO & aging), or the Warden's
 * Revenue & collections page, which carries the aging summary (warden reports
 * have no finance data).
 */
export function financeAgingLink(area: FinanceArea) {
  return area === "admin"
    ? linkOptions({ to: "/admin/reports" })
    : linkOptions({ to: "/warden/revenue" });
}

/** The full reports page, or null where it has no finance reports (Warden). */
export function financeReportsLink(area: FinanceArea) {
  return area === "admin" ? linkOptions({ to: "/admin/reports" }) : null;
}

/** A sub-page of the Finance module, as listed on the Finance landing page. */
export interface FinanceSection {
  key: string;
  to: LinkProps["to"];
  label: string;
  description: string;
  icon: LucideIcon;
}

const ADMIN_SECTIONS: readonly FinanceSection[] = [
  {
    key: "fee-plans",
    to: "/admin/finance/fee-plans",
    label: "Fee templates",
    description: "Rent, mess and deposit templates",
    icon: ReceiptIndianRupee,
  },
  {
    key: "invoices",
    to: "/admin/finance/invoices",
    label: "Invoices",
    description: "All invoices for this property",
    icon: FileText,
  },
  {
    key: "payments",
    to: "/admin/finance/payments",
    label: "Payments",
    description: "Record and review payments",
    icon: Wallet,
  },
  {
    key: "revenue",
    to: "/admin/finance/pnl",
    label: "Revenue & collections",
    description: "Collections, aging, refund approvals",
    icon: BarChart3,
  },
];

/** Each Warden section is gated on the exact key its destination route enforces. */
const WARDEN_SECTIONS: readonly (FinanceSection & { requires: string })[] = [
  {
    key: "fee-plans",
    to: "/warden/fee-plans",
    label: "Fee templates",
    description: "Rent, mess and deposit templates",
    icon: ReceiptIndianRupee,
    requires: "fee_plans_view",
  },
  {
    key: "invoices",
    to: "/warden/invoices",
    label: "Collect payments",
    description: "Unpaid invoices for this property",
    icon: FileText,
    requires: "invoices_view",
  },
  {
    key: "payments",
    to: "/warden/payments",
    label: "Payments",
    description: "Record and review payments",
    icon: Wallet,
    requires: "payments_view",
  },
  {
    key: "revenue",
    to: "/warden/revenue",
    label: "Revenue & collections",
    description: "Collections and aging summary",
    icon: BarChart3,
    // A finance report: never a Warden page (payments_view is not a Warden key).
    requires: "payments_view",
  },
  {
    key: "refunds",
    to: "/warden/refunds",
    label: "Refunds",
    description: "Submit a refund for approval",
    icon: HandCoins,
    requires: "refunds",
  },
];

/** Admin: every Finance sub-page. */
export function adminFinanceSections(): readonly FinanceSection[] {
  return ADMIN_SECTIONS;
}

/** Warden: the Finance sub-pages whose route guard this Warden passes. */
export function wardenFinanceSections(can: (key: string) => boolean): FinanceSection[] {
  return WARDEN_SECTIONS.filter((s) => can(s.requires));
}
