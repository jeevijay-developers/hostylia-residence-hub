import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ShieldOff } from "lucide-react";

import {
  FinanceWorkspace,
  FinanceWorkspaceHeader,
} from "@/components/hostel/finance/FinanceWorkspace";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { WardenNoPropertyCard } from "@/components/warden/finance/WardenFinanceFrame";
import { WardenFinanceSections } from "@/components/warden/finance/WardenFinanceSections";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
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
 * /warden/finance — tiles for the Finance sub-pages this Warden may open (fee
 * plans, invoices, payments, revenue & collections, refunds), then the same
 * finance workspace Admin uses (FinanceWorkspace, shared — not duplicated) for
 * the Warden's own assigned property. Finance is default-deny for a Warden:
 * every tile and card is gated on the exact permission key its data /
 * destination route enforces (see finance-access.ts), so Admin can grant any
 * subset. Cards the Warden cannot read are hidden, never shown as zeros. No
 * visible page title (the top bar shows it). RLS is the real boundary.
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
      <WardenScreen title="Finance">
        <div className="space-y-5" aria-busy="true" aria-label="Loading finance">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-2xl" />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }

  if (!wardenHasAnyFinance(can)) {
    return (
      <WardenScreen title="Finance">
        <div
          className={cn(softCardClasses, "flex flex-col items-center gap-3 p-8 text-center")}
          role="alert"
        >
          <IconTile icon={ShieldOff} tone="danger" shape="circle" />
          <p className="max-w-md text-sm text-foreground">
            You don&apos;t have permission to view any Finance module. Ask your Hostel Admin to
            grant access under Customize Permissions.
          </p>
        </div>
      </WardenScreen>
    );
  }

  const sections = <WardenFinanceSections sections={wardenFinanceSections(can)} />;

  if (propertyRowQ.isError) {
    return (
      <WardenScreen title="Finance">
        {sections}
        <WardenErrorState
          title="We couldn't load your property"
          onRetry={() => void propertyRowQ.refetch()}
          isRetrying={propertyRowQ.isFetching}
        />
      </WardenScreen>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!propertyId || !property) {
    return (
      <WardenScreen title="Finance">
        <WardenNoPropertyCard />
      </WardenScreen>
    );
  }

  return (
    // No WardenScreen `title`: FinanceWorkspaceHeader renders the sr-only <h1>.
    <WardenScreen>
      <FinanceWorkspace
        // Remount per property so the trend range and open dialogs never leak across.
        key={property.id}
        propertyId={property.id}
        area="warden"
        permissions={wardenFinancePermissions(can)}
        header={
          <>
            <FinanceWorkspaceHeader />
            {sections}
          </>
        }
      />
    </WardenScreen>
  );
}
