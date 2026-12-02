import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { PaymentsWorkspace } from "@/components/finance/PaymentsWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/payments")({
  validateSearch: (search: Record<string, unknown>): { paidToday?: string } => ({
    paidToday: typeof search.paidToday === "string" ? search.paidToday : undefined,
  }),
  head: () => ({ meta: [{ title: "Payments — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="payments_view">
      <WardenPaymentsPage />
    </StaffModuleGuard>
  ),
});

function WardenPaymentsPage() {
  const { paidToday } = Route.useSearch();
  const navigate = useNavigate();
  const { propertyId, can, isLoading } = useWardenPermissions();
  if (isLoading) return <Skeleton className="h-64 w-full rounded-2xl" />;
  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        No property assigned to your account yet — contact your Hostel Admin.
      </p>
    );
  return (
    <PaymentsWorkspace
      key={propertyId}
      propertyId={propertyId}
      // Recording lists the open invoices, so it needs invoices_view too.
      canRecord={can("payments_create") && can("invoices_view")}
      canViewDues={can("invoices_view")}
      onlyCapturedToday={paidToday === "1"}
      onClearToday={() => navigate({ to: "/warden/payments", search: {} })}
    />
  );
}
