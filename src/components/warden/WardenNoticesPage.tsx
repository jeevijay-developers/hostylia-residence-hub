import { useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Info, ShieldOff } from "lucide-react";

import { NoticesWorkspace } from "@/components/hostel/notices/NoticesWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { accountantNoticesPermissions, wardenNoticesPermissions } from "@/lib/notices-access";
import {
  useAccountantPermissions,
  useMyStaffProperty,
  useWardenPermissions,
} from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";

/**
 * /warden/notices and /accountant/notices (both routes render this): the same notices workspace Admin
 * uses (NoticesWorkspace, shared — not duplicated) for the staff member's own assigned property, with
 * actions gated by their real permissions — wardenNoticesPermissions over the Warden's resolver,
 * accountantNoticesPermissions over the Accountant's (see notices-access.ts).
 */
export function WardenNoticesPage() {
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  return <StaffNoticesWorkspace area={isAccountantView ? "accountant" : "warden"} />;
}

/** A Warden's or Accountant's notices: the shared workspace for their one assigned property. */
function StaffNoticesWorkspace({ area }: { area: "warden" | "accountant" }) {
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const userId = roleQ.data?.userId ?? null;
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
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
    (!!userId && propQ.isLoading) ||
    (!!propertyId && propertyRowQ.isLoading);

  if (isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading notices">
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

  const permissions =
    area === "accountant"
      ? accountantNoticesPermissions(can, { blockId })
      : wardenNoticesPermissions(can, { blockId });
  if (!permissions.canView) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
        <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          You don't have permission to manage notices. Ask your Hostel Admin for access.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {!permissions.canCreate ? (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Your assignment is limited to one block, so you can read published notices but not send
          them. Ask your Hostel Admin for a property-wide assignment to send notices.
        </p>
      ) : null}
      {area === "accountant" && permissions.canCreate ? (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Your notices are delivered in-app. SMS, WhatsApp and Email can only be sent by Hostel
          Admins and Wardens.
        </p>
      ) : null}
      <NoticesWorkspace
        // Remount per property so search, filters, pages and open dialogs never leak across.
        key={property.id}
        tenantId={tenantId}
        propertyId={property.id}
        area={area}
        permissions={permissions}
        currentUserId={userId}
        showTitle
        headerExtra={
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
            <Building2 className="h-4 w-4" aria-hidden="true" />
            {property.name}
          </span>
        }
      />
    </div>
  );
}
