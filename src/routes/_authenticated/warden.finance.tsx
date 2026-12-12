import { createFileRoute } from "@tanstack/react-router";
import { ShieldOff } from "lucide-react";

import {
  FinanceWorkspace,
  FinanceWorkspaceHeader,
} from "@/components/hostel/finance/FinanceWorkspace";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { WardenDesktopStateCard } from "@/components/warden/finance/WardenDesktopStateCard";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { WardenFinanceSections } from "@/components/warden/finance/WardenFinanceSections";
import { WardenScreen } from "@/components/warden/ui";
import {
  wardenFinancePermissions,
  wardenFinanceSections,
  wardenHasAnyFinance,
} from "@/lib/finance-access";
import { useWardenPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/warden/finance")({
  head: () => ({ meta: [{ title: "Finance — Hostylia" }] }),
  component: WardenFinancePage,
});

/**
 * /warden/finance — the same Finance workspace as /admin/finance, for the Warden's assigned
 * property. Every card, KPI, quick action and sub-page tile is filtered by the Warden's own
 * permission keys (wardenFinancePermissions / wardenFinanceSections), so a Warden only sees what
 * their role grants; with no finance key at all they get the no-access card. /warden/invoices,
 * /warden/payments, /warden/fee-plans, /warden/refunds and /warden/revenue stay as the sub-pages
 * and keep their own route guards. UX only — RLS and each server function re-check everything.
 */
function WardenFinancePage() {
  const { can, propertyId, isLoading } = useWardenPermissions();

  if (!isLoading && !wardenHasAnyFinance(can)) {
    return (
      <WardenScreen title="Finance" width="wide">
        <div>
          <div
            className={cn(
              softCardClasses,
              "flex flex-col items-center gap-3 p-8 text-center lg:hidden",
            )}
            role="alert"
          >
            <IconTile icon={ShieldOff} tone="danger" shape="circle" />
            <p className="max-w-md text-sm text-foreground">
              You don&apos;t have access to Finance. Your Hostel Admin can turn on Finance for you
              under Customize permissions.
            </p>
          </div>
          <WardenDesktopStateCard
            icon={ShieldOff}
            tone="danger"
            isAlert
            title="No access to Finance"
            description="You don't have access to Finance. Your Hostel Admin can turn on Finance for you under Customize permissions."
          />
        </div>
      </WardenScreen>
    );
  }

  return (
    <WardenFinanceFrame title="Finance" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <FinanceWorkspace
          // Remount per property so the trend range and open dialogs never leak across.
          key={id}
          propertyId={id}
          area="warden"
          permissions={wardenFinancePermissions(can)}
          header={
            <>
              <FinanceWorkspaceHeader />
              <WardenFinanceSections sections={wardenFinanceSections(can)} />
            </>
          }
        />
      )}
    </WardenFinanceFrame>
  );
}
