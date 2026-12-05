import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RefundHistoryPanel } from "@/components/finance/RefundHistoryPanel";
import { RefundRequestForm } from "@/components/finance/RefundRequestForm";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { WardenRefundsOverview } from "@/components/warden/finance/WardenRefundsOverview";
import { useIsLgUp } from "@/components/warden/finance/useIsLgUp";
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
 *
 * Phones / tablets: the form, then the history, exactly as before. lg+: the
 * reference anatomy — actions row + refund KPI row (WardenRefundsOverview,
 * mounted only at lg+ so phones never fetch its counts), then from 2xl the
 * history card as the main column with the request form card beside it.
 */
function WardenRefundsPage() {
  const { propertyId, can, isLoading } = useWardenPermissions();
  const isDesktop = useIsLgUp();
  return (
    <WardenFinanceFrame
      title="Refunds"
      hasOwnHeading={false}
      isLoading={isLoading}
      propertyId={propertyId}
    >
      {(id) => (
        <>
          {isDesktop ? (
            <WardenRefundsOverview
              key={`overview-${id}`}
              propertyId={id}
              canViewPayments={can("payments_view")}
            />
          ) : null}
          {/* Stacked until 2xl: beside the sidebar a side-by-side history column is too narrow
              for its table. From 2xl the history is the main column and the form sits on the
              right (DOM order — form first — is unchanged, so phones read it the same way). */}
          <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] 2xl:items-start">
            <div className="2xl:col-start-2 2xl:row-start-1 2xl:min-w-0">
              <RefundRequestForm key={`form-${id}`} propertyId={id} />
            </div>
            {/* min-w-0: the table scrolls inside its card instead of widening the grid. */}
            <div className="min-w-0 2xl:col-start-1 2xl:row-start-1">
              <RefundHistoryPanel key={`history-${id}`} propertyId={id} />
            </div>
          </div>
        </>
      )}
    </WardenFinanceFrame>
  );
}
