import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { FeePlansPanel } from "@/components/finance/FeePlansPanel";
import { WardenFinanceFrame } from "@/components/warden/finance/WardenFinanceFrame";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/fee-plans")({
  head: () => ({ meta: [{ title: "Fee Templates — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="fee_plans_view">
      <WardenFeePlansPage />
    </StaffModuleGuard>
  ),
});

/** Fee templates: view always (route guard), create / edit only with their own keys. */
function WardenFeePlansPage() {
  const { propertyId, can, isLoading } = useWardenPermissions();
  return (
    <WardenFinanceFrame title="Fee Templates" isLoading={isLoading} propertyId={propertyId}>
      {(id) => (
        <FeePlansPanel
          key={id}
          propertyId={id}
          canCreate={can("fee_plans_create")}
          canEdit={can("fee_plans_edit")}
        />
      )}
    </WardenFinanceFrame>
  );
}
