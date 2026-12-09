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
  // Payment history (and the deposit ledger) needs payments_view, which is never a Warden key
  // (PRM1), so this route refuses every Warden. A Warden with Cash collection records payments on
  // /warden/invoices ("Collect payments"), the Students tab or the student profile instead.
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
          // Unreachable for a Warden (see the guard); kept consistent with Cash collection.
          canRecord={can("cash_collection")}
          canViewDues={can("invoices_view")}
          onlyCapturedToday={paidToday === "1"}
          onClearToday={() => navigate({ to: "/warden/payments", search: {} })}
        />
      )}
    </WardenFinanceFrame>
  );
}
