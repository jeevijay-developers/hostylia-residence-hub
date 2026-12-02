import { useRouterState, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, ShieldOff } from "lucide-react";

import { ComplaintsWorkspace } from "@/components/hostel/complaints/ComplaintsWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import {
  accountantComplaintsPermissions,
  wardenComplaintsPermissions,
} from "@/lib/complaints-access";
import {
  useAccountantPermissions,
  useMyStaffProperty,
  useWardenPermissions,
} from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { complaintsSearchSchema } from "@/schemas/staff-search";

/**
 * /warden/complaints and /accountant/complaints (both routes render this): the same complaints
 * workspace Admin uses (ComplaintsWorkspace, shared — not duplicated) for the staff member's own
 * assigned property, with actions gated by their real granted permissions —
 * wardenComplaintsPermissions over the Warden's resolver, accountantComplaintsPermissions over the
 * Accountant's (see complaints-access.ts). Both routes keep their StaffModuleGuard (`complaints`)
 * and the ?status= / ?complaintId= deep links.
 */
export function WardenComplaintsPage() {
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  return <StaffComplaintsWorkspace area={isAccountantView ? "accountant" : "warden"} />;
}

/** A Warden's or Accountant's complaints: the shared workspace for their one assigned property. */
function StaffComplaintsWorkspace({ area }: { area: "warden" | "accountant" }) {
  // Both routes validate the same complaintsSearchSchema.
  const search = complaintsSearchSchema.safeParse(useSearch({ strict: false }));
  const status = search.success ? search.data.status : undefined;
  const complaintId = search.success ? search.data.complaintId : undefined;
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(roleQ.data?.userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  // Each resolver only queries for its own role, so just the matching one runs.
  const warden = useWardenPermissions();
  const accountant = useAccountantPermissions();
  const { can, blockId, isLoading: permsLoading } = area === "accountant" ? accountant : warden;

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

  const isLoading =
    roleQ.isLoading ||
    permsLoading ||
    (!!roleQ.data?.userId && propQ.isLoading) ||
    (!!propertyId && propertyRowQ.isLoading);

  if (isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading complaints">
        <Skeleton className="h-12 rounded-2xl" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  const isError = roleQ.isError || propQ.isError || propertyRowQ.isError;
  if (isError) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
        <p className="text-sm text-foreground">We couldn't load your property. Please try again.</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => {
            if (roleQ.isError) void roleQ.refetch();
            if (propQ.isError) void propQ.refetch();
            if (propertyRowQ.isError) void propertyRowQ.refetch();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!tenantId || !property) {
    return (
      <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
        <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          No property is assigned to your account yet — contact your Hostel Admin.
        </p>
      </div>
    );
  }

  // The route's StaffModuleGuard already sends a user without `complaints` to /403; this is
  // the same check in case the permission changes while the page is open.
  if (!can("complaints")) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
        <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          You don't have permission to view complaints. Ask your Hostel Admin for access.
        </p>
      </div>
    );
  }

  return (
    <ComplaintsWorkspace
      // Remount per property so search, filters, pages and open dialogs never leak across.
      key={property.id}
      tenantId={tenantId}
      propertyId={property.id}
      propertySlug={String(property.slug)}
      area={area}
      permissions={
        area === "accountant"
          ? accountantComplaintsPermissions(can, blockId)
          : wardenComplaintsPermissions(can, blockId)
      }
      initialStatus={status}
      initialComplaintId={complaintId}
      showTitle
      headerExtra={
        <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
          <Building2 className="h-4 w-4" aria-hidden="true" />
          {property.name}
        </span>
      }
    />
  );
}
