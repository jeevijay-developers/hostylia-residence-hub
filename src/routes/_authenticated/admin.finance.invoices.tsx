import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { InvoicesWorkspace } from "@/components/finance/InvoicesWorkspace";
import { invoiceScopeSearchSchema } from "@/lib/report-range";
import { useResolvedRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/finance/invoices")({
  // ?scope=overdue&from=&to= : opened from Reports > Overdue Invoices with the period it was counted for.
  // ?create=true : opened from a "Create invoice" shortcut.
  validateSearch: invoiceScopeSearchSchema,
  head: () => ({ meta: [{ title: "Invoices — Hostylia" }] }),
  component: AdminInvoicesPage,
});

function AdminInvoicesPage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  const { data: role } = useResolvedRole();
  // Create / edit / void are Hostel-Admin actions (RLS + the server functions re-check).
  const isHostelAdmin = role?.role === "HOSTEL_ADMIN";
  const search = Route.useSearch();
  const navigate = useNavigate();

  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        Choose a property first.
      </p>
    );

  return (
    <InvoicesWorkspace
      // Remount per property (and once the role is known) so filters and dialogs never leak across.
      key={`${propertyId}-${isHostelAdmin}`}
      propertyId={propertyId}
      permissions={{
        canCreate: isHostelAdmin,
        canEdit: isHostelAdmin,
        canVoid: isHostelAdmin,
        canExport: isHostelAdmin,
        canRecordPayment: isHostelAdmin,
        canViewPayments: isHostelAdmin,
      }}
      overdueScope={search.scope === "overdue" ? { from: search.from, to: search.to } : null}
      onClearOverdueScope={() => navigate({ to: "/admin/finance/invoices", search: {} })}
      isCreateOpenInitially={!!search.create}
      onCreateClosed={() => {
        // Drop ?create so a refresh or Back doesn't reopen the dialog.
        if (search.create) {
          navigate({
            to: "/admin/finance/invoices",
            search: { ...search, create: undefined },
            replace: true,
          });
        }
      }}
    />
  );
}
