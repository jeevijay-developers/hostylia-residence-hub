import { createFileRoute } from "@tanstack/react-router";

import { AccountantFinanceFrame } from "@/components/accountant/finance/AccountantFinanceFrame";
import { DepositLedgerPanel } from "@/components/finance/DepositLedgerPanel";
import { useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/deposit-ledger")({
  head: () => ({ meta: [{ title: "Deposit Ledger — Hostylia" }] }),
  component: AccDepositLedgerPage,
});

/**
 * Read-only security-deposit ledger per student (RLS dep_ledger_staff_read via
 * is_finance_staff is the boundary). Phones: transaction cards with type + date range in a
 * bottom sheet; desktop keeps the table.
 */
function AccDepositLedgerPage() {
  const { propertyId, isLoading } = useAccountantProperty();
  return (
    <AccountantFinanceFrame
      title="Deposit Ledger"
      hasOwnHeading={false}
      isLoading={isLoading}
      propertyId={propertyId}
    >
      {(id) => <DepositLedgerPanel key={id} propertyId={id} />}
    </AccountantFinanceFrame>
  );
}
