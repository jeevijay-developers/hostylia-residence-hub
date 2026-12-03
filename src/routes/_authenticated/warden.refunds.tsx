import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RefundHistoryPanel } from "@/components/finance/RefundHistoryPanel";
import { RefundRequestForm } from "@/components/finance/RefundRequestForm";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/refunds")({
  head: () => ({ meta: [{ title: "Refunds — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="refunds">
      <WardenRefundsPage />
    </StaffModuleGuard>
  ),
});

/**
 * Submit a refund for approval + this property's refund history. Maker-checker
 * is unchanged: a Warden only initiates (status PENDING_APPROVAL); a different
 * user (Hostel Admin) approves, and the Warden view never offers processing.
 */
function WardenRefundsPage() {
  const { propertyId, isLoading } = useWardenPermissions();
  return (
    <WardenFinanceFrame
      title="Refunds"
      hasOwnHeading={false}
      isLoading={isLoading}
      propertyId={propertyId}
    >
      {(id) => (
        // Stacked until 2xl: beside the sidebar a side-by-side history column is too narrow
        // for its table.
        <div className="grid gap-5 2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] 2xl:items-start">
          <RefundRequestForm key={`form-${id}`} propertyId={id} />
          <RefundHistoryPanel key={`history-${id}`} propertyId={id} />
        </div>
      )}
    </WardenFinanceFrame>
  );
}
