import { createFileRoute } from "@tanstack/react-router";

import { PaymentsWorkspace } from "@/components/finance/PaymentsWorkspace";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/finance/payments")({
  head: () => ({ meta: [{ title: "Payments — Hostylia" }] }),
  component: AdminPaymentsPage,
});

function AdminPaymentsPage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        Choose a property first.
      </p>
    );
  return <PaymentsWorkspace key={propertyId} propertyId={propertyId} canRecord canViewDues />;
}
