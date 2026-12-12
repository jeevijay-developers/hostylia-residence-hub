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
  // Payment history (and the deposit ledger) needs payments_view, an optional Finance key a Warden
  // holds only when the Hostel Admin turns it on; without it this route goes to /403. Recording a
  // payment needs payments_create + invoices_view and also works from /warden/invoices.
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
          // payments_create + invoices_view (synthetic key cash_collection).
          canRecord={can("cash_collection")}
          canViewDues={can("invoices_view")}
          onlyCapturedToday={paidToday === "1"}
          onClearToday={() => navigate({ to: "/warden/payments", search: {} })}
        />
      )}
    </WardenFinanceFrame>
  );
}
