import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RevenueWorkspace } from "@/components/finance/RevenueWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

/**
 * Warden's view of Admin's "Revenue & Collections" (admin.finance.pnl.tsx) —
 * reuses the same RevenueWorkspace component with export turned off.
 *
 * Revenue & collections is a finance report, never a Warden page (PRM1 + owner
 * decision 2026-12-09: a Warden's only finance access is the optional Cash
 * collection toggle). The guard is therefore on payments_view, which is not a
 * Warden catalog key, so every Warden is sent to /403 — it used to be
 * invoices_view, which the "View dues" toggle would now open. Refund approvals
 * stay Hostel-Admin-only (maker-checker) in any case.
 */
export const Route = createFileRoute("/_authenticated/warden/revenue")({
  head: () => ({ meta: [{ title: "Revenue & Collections — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="payments_view">
      <WardenRevenuePage />
    </StaffModuleGuard>
  ),
});

function WardenRevenuePage() {
  const { propertyId, isLoading } = useWardenPermissions();
  return (
    <WardenFinanceFrame title="Revenue & Collections" isLoading={isLoading} propertyId={propertyId}>
      {(id) => <RevenueWorkspace key={id} propertyId={id} showExport={false} />}
    </WardenFinanceFrame>
  );
}
