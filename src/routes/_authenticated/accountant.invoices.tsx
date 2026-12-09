import { createFileRoute } from "@tanstack/react-router";

import { AccountantFinanceFrame } from "@/components/accountant/finance/AccountantFinanceFrame";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { InvoicesWorkspace } from "@/components/finance/InvoicesWorkspace";
import { useAccountantPermissions, useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/invoices")({
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  head: () => ({ meta: [{ title: "Invoices — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="invoices_view" title="Invoices">
      <AccInvoicesPage />
    </StaffModuleGuard>
  ),
});

/**
 * Invoice list: view, download and (with payment rights) record payments; creating / editing /
 * voiding stays with the Hostel Admin. Phones get the card list with status + sort in a bottom
 * sheet; desktop keeps the sortable table.
 */
function AccInvoicesPage() {
  const { status } = Route.useSearch();
  const { propertyId, isLoading } = useAccountantProperty();
  const { can, isLoading: permsLoading } = useAccountantPermissions();

  return (
    <AccountantFinanceFrame
      title="Invoices"
      isLoading={isLoading || permsLoading}
      propertyId={propertyId}
    >
      {(id) => (
        <InvoicesWorkspace
          key={id}
          propertyId={id}
          permissions={{
            canCreate: false,
            canEdit: false,
            canVoid: false,
            canExport: false,
            canRecordPayment: can("payments_create") && can("payments_view"),
            canViewPayments: can("payments_view"),
          }}
          initialStatus={status}
          filtersInSheet
        />
      )}
    </AccountantFinanceFrame>
  );
}
