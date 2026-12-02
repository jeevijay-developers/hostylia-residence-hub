import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { PaymentsWorkspace } from "@/components/finance/PaymentsWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountantPermissions, useAccountantProperty } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/accountant/payments")({
  validateSearch: (search: Record<string, unknown>): { paidToday?: string } => ({
    paidToday: typeof search.paidToday === "string" ? search.paidToday : undefined,
  }),
  head: () => ({ meta: [{ title: "Payments — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="payments_view">
      <AccPaymentsPage />
    </StaffModuleGuard>
  ),
});

function AccPaymentsPage() {
  const { paidToday } = Route.useSearch();
  const navigate = useNavigate();
  const { propertyId, isLoading } = useAccountantProperty();
  // Accountants record payments and read invoices by default; an Admin can switch either off.
  const { can, isLoading: permsLoading } = useAccountantPermissions();
  const canViewInvoices = can("invoices_view");
  const canCreate = can("payments_create");
  if (isLoading || permsLoading) return <Skeleton className="h-64 w-full rounded-2xl" />;
  if (!propertyId)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 bg-card p-6 text-sm text-muted-foreground">
        No property assigned to your account yet — contact your Hostel Admin.
      </p>
    );
  return (
    <PaymentsWorkspace
      key={propertyId}
      propertyId={propertyId}
      canRecord={canCreate && canViewInvoices}
      canViewDues={canViewInvoices}
      onlyCapturedToday={paidToday === "1"}
      onClearToday={() => navigate({ to: "/accountant/payments", search: {} })}
    />
  );
}
