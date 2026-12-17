import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RevenueWorkspace } from "@/components/finance/RevenueWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

/**
 * Warden's view of Admin's "Revenue & Collections" (admin.finance.pnl.tsx) —
 * reuses the same RevenueWorkspace component with export turned off.
 *
 * Revenue & collections is a finance report: the guard is on payments_view (an
 * optional Finance key, off by default), not invoices_view, so "View dues" alone
 * never opens it; without payments_view the Warden is sent to /403. Refund
 * approvals stay Hostel-Admin-only (maker-checker) in any case.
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
