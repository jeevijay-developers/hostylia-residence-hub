import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { InvoicesWorkspace } from "@/components/finance/InvoicesWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/invoices")({
  // ?create=true : opened from the Finance "Create invoice" shortcut.
  validateSearch: (search: Record<string, unknown>): { status?: string; create?: boolean } => ({
    status: typeof search.status === "string" ? search.status : undefined,
    create: search.create === true || search.create === "true" ? true : undefined,
  }),
  head: () => ({ meta: [{ title: "Invoices — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="invoices_view">
      <WardenInvoicesPage />
    </StaffModuleGuard>
  ),
});

/**
 * The Warden's Invoices page (Finance section of the staff permission catalog, all off by default).
 * "View dues" (invoices_view) opens it read-only; "Record" (payments_create, which requires View
 * dues) adds Record payment; "Raise" (invoices_create) and "Edit" (invoices_edit) add Create /
 * Edit invoice; invoices_delete (with Edit) adds Void; payments_view adds "Download receipt". It
 * opens on the invoices that still carry a balance, without the property-wide dues KPIs (those are
 * on the Finance page). Exporting invoices stays with the Hostel Admin. UI only — RLS re-checks.
 */
function WardenInvoicesPage() {
  const { status, create } = Route.useSearch();
  const navigate = useNavigate();
  const { propertyId, can, isLoading } = useWardenPermissions();

  return (
    <WardenFinanceFrame title="Invoices" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <InvoicesWorkspace
          key={id}
          propertyId={id}
          permissions={{
            canCreate: can("invoices_create"),
            canEdit: can("invoices_edit"),
            // Voiding is an invoice UPDATE (RLS: can_edit_invoices) and the "Delete" toggle's action.
            canVoid: can("invoices_delete") && can("invoices_edit"),
            canExport: false,
            canRecordPayment: can("cash_collection"),
            canViewPayments: can("payments_view"),
          }}
          initialStatus={status ?? "OUTSTANDING"}
          showKpis={false}
          isCreateOpenInitially={!!create}
          onCreateClosed={() => {
            // Drop ?create so a refresh or Back doesn't reopen the dialog.
            if (create) {
              navigate({
                to: "/warden/invoices",
                search: { status, create: undefined },
                replace: true,
              });
            }
          }}
          heading={{
            title: "Invoices",
            description: can("cash_collection")
              ? "Dues and unpaid invoices for this property. Record cash, cheque, UPI or bank-transfer payments against them."
              : "Dues and unpaid invoices for this property",
          }}
        />
      )}
    </WardenFinanceFrame>
  );
}
