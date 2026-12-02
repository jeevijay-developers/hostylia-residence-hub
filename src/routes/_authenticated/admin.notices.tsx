import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { NoticesWorkspace } from "@/components/hostel/notices/NoticesWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { ADMIN_NOTICES_PERMISSIONS } from "@/lib/notices-access";
import { useResolvedRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/notices")({
  head: () => ({ meta: [{ title: "Notices — Hostylia" }] }),
  component: AdminNoticesRoute,
});

/**
 * /admin/notices — the same notices workspace as a property's Notices tab, for the property chosen in the
 * sidebar property switcher (no picker on the page, as on Finance).
 */
function AdminNoticesRoute() {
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

  if (!tenantId || propertiesQ.isLoading) {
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

  if (propertiesQ.isError || !property) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center">
        <p className="text-sm text-foreground">
          {propertiesQ.isError
            ? "We couldn't load your properties. Please try again."
            : "Add a property first — notices are sent per property."}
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
    );
  }

  return (
    <NoticesWorkspace
      // Remount per property so search, filters, pages and open dialogs never leak across.
      key={property.id}
      tenantId={tenantId}
      propertyId={property.id}
      area="admin"
      permissions={ADMIN_NOTICES_PERMISSIONS}
      currentUserId={resolved?.userId ?? null}
      showTitle
    />
  );
}
