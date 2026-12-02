import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, ShieldOff } from "lucide-react";

import { FinanceSectionsCard } from "@/components/hostel/finance/FinanceSectionsCard";
import {
  FinanceWorkspace,
  FinanceWorkspaceHeader,
} from "@/components/hostel/finance/FinanceWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  wardenFinancePermissions,
  wardenFinanceSections,
  wardenHasAnyFinance,
} from "@/lib/finance-access";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/finance")({
  head: () => ({ meta: [{ title: "Finance — Hostylia" }] }),
  component: WardenFinancePage,
});

/**
 * /warden/finance — the same finance workspace Admin uses (FinanceWorkspace,
 * shared — not duplicated) for the Warden's own assigned property, plus links
 * to the Warden finance sub-pages (fee plans, invoices, payments, revenue &
 * collections, refunds). Finance is default-deny for a Warden: every card and
 * link is gated on the exact permission key its data / destination route
 * enforces (see finance-access.ts), so Admin can grant any subset. Cards the
 * Warden cannot read are hidden, never shown as zeros. RLS is the real boundary.
 */
function WardenFinancePage() {
  const { can, propertyId, isLoading: permsLoading } = useWardenPermissions();

  const propertyRowQ = useQuery({
    queryKey: ["warden-own-property-row", propertyId, "with-status"],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name, slug, status")
        .eq("id", propertyId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your property. Please try again.");
      return data;
    },
  });

  if (permsLoading || (!!propertyId && propertyRowQ.isLoading)) {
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

  if (!wardenHasAnyFinance(can)) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
        <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          You don't have permission to view any Finance module. Ask your Hostel Admin to grant
          access under Customize Permissions.
        </p>
      </div>
    );
  }

  const sections = <FinanceSectionsCard sections={wardenFinanceSections(can)} />;

  if (propertyRowQ.isError) {
    return (
      <div className="w-full space-y-4 sm:space-y-5">
        <FinanceWorkspaceHeader />
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <p className="text-sm text-foreground">
            We couldn't load your property. Please try again.
          </p>
          <Button variant="outline" className="mt-4" onClick={() => propertyRowQ.refetch()}>
            Try again
          </Button>
        </div>
        {sections}
      </div>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!propertyId || !property) {
    return (
      <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
        <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          No property is assigned to your account yet — contact your Hostel Admin.
        </p>
      </div>
    );
  }

  return (
    <FinanceWorkspace
      // Remount per property so the trend range and open dialogs never leak across.
      key={property.id}
      propertyId={property.id}
      area="warden"
      permissions={wardenFinancePermissions(can)}
      header={
        <>
          <FinanceWorkspaceHeader
            extra={
              <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
                <Building2 className="h-4 w-4" aria-hidden="true" />
                {property.name}
              </span>
            }
          />
          {sections}
        </>
      }
    />
  );
}
