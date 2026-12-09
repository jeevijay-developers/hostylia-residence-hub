import { createFileRoute } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { InvoicesWorkspace } from "@/components/finance/InvoicesWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/invoices")({
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  head: () => ({ meta: [{ title: "Collect Payments — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="invoices_view">
      <WardenInvoicesPage />
    </StaffModuleGuard>
  ),
});

/**
 * The Warden's Cash collection page (owner decision 2026-12-09: optional toggle, off by default).
 * "View dues" (invoices_view) opens it read-only; "Collect" (payments_create, which requires View
 * dues) adds Record payment. It opens on the invoices that still carry a balance, without the
 * property-wide dues KPIs (a collection tool, not a finance report). Creating, editing, voiding and
 * exporting invoices stay with the Hostel Admin / Accountant; payment history is not a Warden key.
 */
function WardenInvoicesPage() {
  const { status } = Route.useSearch();
  const { propertyId, can, isLoading } = useWardenPermissions();

  return (
    <WardenFinanceFrame title="Collect Payments" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <InvoicesWorkspace
          key={id}
          propertyId={id}
          permissions={{
            canCreate: false,
            canEdit: false,
            canVoid: false,
            canExport: false,
            canRecordPayment: can("cash_collection"),
            // payments_view is never a Warden key: no "Download receipt" after collecting.
            canViewPayments: false,
          }}
          initialStatus={status ?? "OUTSTANDING"}
          showKpis={false}
          heading={{
            title: "Collect payments",
            description: can("cash_collection")
              ? "Record cash, cheque, UPI or bank-transfer payments against residents' unpaid invoices"
              : "Residents' unpaid invoices for this property",
          }}
        />
      )}
    </WardenFinanceFrame>
  );
}
