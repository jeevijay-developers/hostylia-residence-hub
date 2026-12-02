import { createFileRoute } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { InvoicesWorkspace } from "@/components/finance/InvoicesWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/invoices")({
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  head: () => ({ meta: [{ title: "Invoices — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="invoices_view">
      <WardenInvoicesPage />
    </StaffModuleGuard>
  ),
});

/** Invoice list: view, download and (with payment rights) record payments; creating / editing / voiding stays with the Hostel Admin. */
function WardenInvoicesPage() {
  const { status } = Route.useSearch();
  const { propertyId, can, isLoading } = useWardenPermissions();

  if (isLoading) return <Skeleton className="h-64 w-full rounded-2xl" />;
  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        No property assigned to your account yet — contact your Hostel Admin.
      </p>
    );

  return (
    <InvoicesWorkspace
      key={propertyId}
      propertyId={propertyId}
      permissions={{
        canCreate: false,
        canEdit: false,
        canVoid: false,
        canExport: false,
        // Same keys as /warden/payments' Record payment.
        canRecordPayment: can("payments_create") && can("payments_view"),
      }}
      initialStatus={status}
    />
  );
}
