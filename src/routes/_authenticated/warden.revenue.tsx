import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RevenueWorkspace } from "@/components/finance/RevenueWorkspace";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

/**
 * Warden's view of Admin's "Revenue & Collections" (admin.finance.pnl.tsx) —
 * reuses the same RevenueWorkspace component (RLS-scoped to this Warden's
 * property via can_view_invoices, same as /warden/invoices), with export
 * turned off (unchanged from before). Deliberately excludes refund approvals —
 * approving a refund is a Hostel-Admin-only maker-checker action (a different
 * user than the one who submitted it via /warden/refunds), never a Warden
 * capability.
 */
export const Route = createFileRoute("/_authenticated/warden/revenue")({
  head: () => ({ meta: [{ title: "Revenue & Collections — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="invoices_view">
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
