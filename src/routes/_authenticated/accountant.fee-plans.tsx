import { createFileRoute } from "@tanstack/react-router";

import { AccountantFinanceFrame } from "@/components/accountant/finance/AccountantFinanceFrame";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { FeePlansPanel } from "@/components/finance/FeePlansPanel";
import { useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/fee-plans")({
  head: () => ({ meta: [{ title: "Fee Plans — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="fee_plans_view" title="Fee Plans">
      <AccFeePlansPage />
    </StaffModuleGuard>
  ),
});

/**
 * Fee templates. Create / edit keep FeePlansPanel's defaults exactly as before (RLS's
 * can_create / can_edit_fee_plans is the real boundary). Phones: the saved list comes first
 * (the form opens from "Create fee template" or a card's Edit) and status + sort sit in a
 * bottom sheet; desktop is unchanged.
 */
function AccFeePlansPage() {
  const { propertyId, isLoading } = useAccountantProperty();
  return (
    <AccountantFinanceFrame title="Fee Plans" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <FeePlansPanel
          key={id}
          propertyId={id}
          title="Fee Plans"
          filtersInSheet
          collapseFormOnPhone
        />
      )}
    </AccountantFinanceFrame>
  );
}
