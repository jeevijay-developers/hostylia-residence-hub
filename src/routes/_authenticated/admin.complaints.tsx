import { useEffect, useMemo, useRef } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

import { ComplaintsWorkspace } from "@/components/hostel/complaints/ComplaintsWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { ADMIN_COMPLAINTS_PERMISSIONS } from "@/lib/complaints-access";
import { useComplaintPropertyId } from "@/lib/property-complaints";
import { useResolvedRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

const complaintsSearchSchema = z.object({
  // Deep-link target: the "View complaint →" toast action of a COMPLAINT_RESOLVED notification
  // (src/lib/notifications.ts) and the notification bell. Opens that complaint's details,
  // switching to its property first.
  complaintId: z.string().uuid().optional(),
  // Preselects the status filter, e.g. the Dashboard's "Open complaints" card (?status=OPEN =
  // every complaint not resolved yet, the same definition as that KPI).
  status: z.string().optional(),
});

export const Route = createFileRoute("/_authenticated/admin/complaints")({
  head: () => ({ meta: [{ title: "Complaints — Hostylia" }] }),
  validateSearch: complaintsSearchSchema,
  component: AdminComplaintsRoute,
});

/**
 * /admin/complaints — the same complaints workspace as a property's Complaints tab, for the
 * property chosen in the sidebar property switcher (no picker on the page, as on Finance).
 */
function AdminComplaintsRoute() {
  const { complaintId, status } = Route.useSearch();
  const { data: resolved } = useResolvedRole();
  const tenantId = resolved?.tenantId ?? null;
  const activePropertyId = usePropertyStore((s) => s.activePropertyId);
  const setActivePropertyId = usePropertyStore((s) => s.setActivePropertyId);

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

  const properties = useMemo(() => propertiesQ.data ?? [], [propertiesQ.data]);
  const property = properties.find((p) => p.id === activePropertyId) ?? properties[0] ?? null;

  // A deep-linked complaint may belong to another property: switch to it once.
  const linkedPropertyQ = useComplaintPropertyId(complaintId);
  const linkedPropertyId = linkedPropertyQ.data ?? null;
  const switchedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!complaintId || !linkedPropertyId || switchedFor.current === complaintId) return;
    if (!properties.some((p) => p.id === linkedPropertyId)) return;
    switchedFor.current = complaintId;
    if (linkedPropertyId !== property?.id) setActivePropertyId(linkedPropertyId);
  }, [complaintId, linkedPropertyId, properties, property?.id, setActivePropertyId]);

  const isResolvingLink = !!complaintId && linkedPropertyQ.isLoading;

  if (!tenantId || propertiesQ.isLoading || isResolvingLink) {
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

  if (propertiesQ.isError || !property) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center">
        <p className="text-sm text-foreground">
          {propertiesQ.isError
            ? "We couldn't load your properties. Please try again."
            : "Add a property first — complaints are managed per property."}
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

  // Only hand the deep link to the workspace of the complaint's own property (an unknown /
  // inaccessible complaint is reported there as "not available").
  const complaintForThisProperty =
    complaintId && (linkedPropertyId === property.id || !linkedPropertyId)
      ? complaintId
      : undefined;

  return (
    <ComplaintsWorkspace
      // Remount per property so search, filters, pages and open dialogs never leak across.
      key={property.id}
      tenantId={tenantId}
      propertyId={property.id}
      propertySlug={String(property.slug)}
      area="admin"
      permissions={ADMIN_COMPLAINTS_PERMISSIONS}
      initialStatus={status}
      initialComplaintId={complaintForThisProperty}
      showTitle
    />
  );
}
