import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { PaymentsWorkspace } from "@/components/finance/PaymentsWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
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
  return (
    <WardenFinanceFrame title="Payments" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <PaymentsWorkspace
          key={id}
          propertyId={id}
          // Recording lists the open invoices, so it needs invoices_view too.
          canRecord={can("payments_create") && can("invoices_view")}
          canViewDues={can("invoices_view")}
          onlyCapturedToday={paidToday === "1"}
          onClearToday={() => navigate({ to: "/warden/payments", search: {} })}
        />
      )}
    </WardenFinanceFrame>
  );
}
