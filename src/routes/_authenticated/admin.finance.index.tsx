import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { FinanceSectionsCard } from "@/components/hostel/finance/FinanceSectionsCard";
import {
  FinanceWorkspace,
  FinanceWorkspaceHeader,
} from "@/components/hostel/finance/FinanceWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useMakePropertyActive } from "@/lib/admin-properties";
import { ADMIN_FINANCE_PERMISSIONS, adminFinanceSections } from "@/lib/finance-access";
import { useResolvedRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/finance/")({
  head: () => ({ meta: [{ title: "Finance — Hostylia" }] }),
  component: AdminFinanceRoute,
});

/**
 * /admin/finance — the same finance workspace as a property's Finance tab, for
 * the property chosen in the sidebar property switcher (no picker on the page),
 * with links to every Finance sub-page (invoices, payments, revenue &
 * collections, fee plans). Those pages read the active property, so the one
 * shown here is made active.
 */
function AdminFinanceRoute() {
  const { data: resolved } = useResolvedRole();
  const tenantId = resolved?.tenantId ?? null;
  const activePropertyId = usePropertyStore((s) => s.activePropertyId);

  const propertiesQ = useQuery({
    queryKey: ["admin-properties-min", tenantId, "with-status"],
    enabled: !!tenantId,
    queryFn: async () => {
      if (!tenantId) return [];
      const { data, error } = await supabase
        .from("properties")
        .select("id, name, slug, status")
        .eq("tenant_id", tenantId)
        .is("deleted_at", null)
        .order("name");
      if (error) throw new Error("We couldn't load your properties. Please try again.");
      return data ?? [];
    },
  });

  const properties = propertiesQ.data ?? [];
  const property = properties.find((p) => p.id === activePropertyId) ?? properties[0] ?? null;
  // A sub-page opened from here must show the same property.
  useMakePropertyActive(property?.id);

  const sections = <FinanceSectionsCard sections={adminFinanceSections()} />;

  if (!tenantId || propertiesQ.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading finance">
        <Skeleton className="h-12 rounded-2xl" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }

  if (propertiesQ.isError || !property) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <FinanceWorkspaceHeader />
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <p className="text-sm text-foreground">
            {propertiesQ.isError
              ? "We couldn't load your properties. Please try again."
              : "Add a property first — finance is managed per property."}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {propertiesQ.isError ? (
              <Button variant="outline" onClick={() => propertiesQ.refetch()}>
                Try again
              </Button>
            ) : (
              <Button asChild>
                <Link to="/admin/properties">Go to properties</Link>
              </Button>
            )}
          </div>
        </div>
        {/* The sections stay reachable even when the figures can't load. */}
        {propertiesQ.isError ? sections : null}
      </div>
    );
  }

  return (
    <FinanceWorkspace
      // Remount per property so the trend range and open dialogs never leak across.
      key={property.id}
      propertyId={property.id}
      area="admin"
      permissions={ADMIN_FINANCE_PERMISSIONS}
      header={
        <>
          <FinanceWorkspaceHeader />
          {sections}
        </>
      }
    />
  );
}
