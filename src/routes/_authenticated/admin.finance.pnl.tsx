import { createFileRoute } from "@tanstack/react-router";

import { RevenueWorkspace } from "@/components/finance/RevenueWorkspace";
import { usePropertyStore } from "@/stores/property-store";

// URL path preserved for stability; UI copy is "Revenue & Collections" per
// DB-Schema.md §50 — v1 has no expense data, do not call this P&L.
export const Route = createFileRoute("/_authenticated/admin/finance/pnl")({
  head: () => ({ meta: [{ title: "Revenue & Collections — Hostylia" }] }),
  component: RevenueCollectionsPage,
});

function RevenueCollectionsPage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);

  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        Choose a property first.
      </p>
    );

  return <RevenueWorkspace key={propertyId} propertyId={propertyId} showRefunds />;
}
