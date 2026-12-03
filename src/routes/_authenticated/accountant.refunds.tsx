import { createFileRoute } from "@tanstack/react-router";

import { AccountantFinanceFrame } from "@/components/accountant/finance/AccountantFinanceFrame";
import { AccountantRefundsScreen } from "@/components/accountant/finance/AccountantRefundsScreen";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/refunds")({
  head: () => ({ meta: [{ title: "Refunds — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="refunds" title="Refunds">
      <AccRefundsPage />
    </StaffModuleGuard>
  ),
});

/**
 * Submit a refund for approval + process approved gateway refunds. Maker-checker is unchanged:
 * requests start PENDING_APPROVAL and a different user (Hostel Admin) approves them.
 */
function AccRefundsPage() {
  const { propertyId, isLoading } = useAccountantProperty();
  return (
    <AccountantFinanceFrame
      title="Refunds"
      hasOwnHeading={false}
      isLoading={isLoading}
      propertyId={propertyId}
    >
      {(id) => <AccountantRefundsScreen key={id} propertyId={id} />}
    </AccountantFinanceFrame>
  );
}
