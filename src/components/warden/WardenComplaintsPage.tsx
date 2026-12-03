import { useRouterState, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ComplaintsWorkspace } from "@/components/hostel/complaints/ComplaintsWorkspace";
import {
  NoPermissionState,
  NoPropertyState,
  StaffScreenSkeleton,
} from "@/components/warden/attendance/StaffScreenStates";
import { ComplaintPhoneKpis } from "@/components/warden/complaints/ComplaintPhoneKpis";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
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
 *
 * Phones get a compact 2x2 of the numbers. Warden phones (`mobileFirst`) also get
 * search + one Filter sheet, compact list rows and a pager in the card header; the
 * Accountant keeps the card list with 40px status tabs and inline selects.
 * From md the table / Kanban board is unchanged.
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
      <WardenScreen title="Complaints" width="wide">
        <StaffScreenSkeleton label="Loading complaints" />
      </WardenScreen>
    );
  }

  const isError = roleQ.isError || propQ.isError || propertyRowQ.isError;
  if (isError) {
    return (
      <WardenScreen title="Complaints" width="wide">
        <WardenErrorState
          title="Couldn't load your property"
          onRetry={() => {
            if (roleQ.isError) void roleQ.refetch();
            if (propQ.isError) void propQ.refetch();
            if (propertyRowQ.isError) void propertyRowQ.refetch();
          }}
          isRetrying={roleQ.isFetching || propQ.isFetching || propertyRowQ.isFetching}
        />
      </WardenScreen>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!tenantId || !property) {
    return (
      <WardenScreen title="Complaints" width="wide">
        <NoPropertyState />
      </WardenScreen>
    );
  }

  // The route's StaffModuleGuard already sends a user without `complaints` to /403; this is
  // the same check in case the permission changes while the page is open.
  if (!can("complaints")) {
    return (
      <WardenScreen title="Complaints" width="wide">
        <NoPermissionState what="complaints" />
      </WardenScreen>
    );
  }

  // No WardenScreen title: the workspace's ModulePageHeader renders the screen's <h1>
  // (sr-only under the Warden layout, where the top bar shows the title).
  return (
    <WardenScreen width="wide">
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
        // Phones (Warden and Accountant): a compact 2x2 of the numbers so the list starts near
        // the top. Same stats query as the KPI tiles, so no extra request or wider read.
        phoneKpis={<ComplaintPhoneKpis propertyId={property.id} />}
        // Warden phones: Export on the right, search + one Filter sheet (sort and every
        // filter), compact rows and a header pager. The Accountant keeps today's phone layout.
        mobileFirst={area === "warden"}
      />
    </WardenScreen>
  );
}
