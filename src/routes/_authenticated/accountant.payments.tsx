import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AccountantFinanceFrame } from "@/components/accountant/finance/AccountantFinanceFrame";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { PaymentsWorkspace } from "@/components/finance/PaymentsWorkspace";
import { useAccountantPermissions, useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/payments")({
  validateSearch: (search: Record<string, unknown>): { paidToday?: string } => ({
    paidToday: typeof search.paidToday === "string" ? search.paidToday : undefined,
  }),
  head: () => ({ meta: [{ title: "Payments — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="payments_view" title="Payments">
      <AccPaymentsPage />
    </StaffModuleGuard>
  ),
});

function AccPaymentsPage() {
  const { paidToday } = Route.useSearch();
  const navigate = useNavigate();
  const { propertyId, isLoading } = useAccountantProperty();
  // Accountants record payments and read invoices by default; an Admin can switch either off.
  const { can, isLoading: permsLoading } = useAccountantPermissions();
  const canViewInvoices = can("invoices_view");
  const canCreate = can("payments_create");
  return (
    <AccountantFinanceFrame
      title="Payments"
      isLoading={isLoading || permsLoading}
      propertyId={propertyId}
    >
      {(id) => (
        <PaymentsWorkspace
          key={id}
          propertyId={id}
          canRecord={canCreate && canViewInvoices}
          canViewDues={canViewInvoices}
          onlyCapturedToday={paidToday === "1"}
          onClearToday={() => navigate({ to: "/accountant/payments", search: {} })}
          filtersInSheet
        />
      )}
    </AccountantFinanceFrame>
  );
}
