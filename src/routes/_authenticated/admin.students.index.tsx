import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";

import { StudentsWorkspace } from "@/components/hostel/students/StudentsWorkspace";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { STUDENT_FILTERS, type StudentFilter } from "@/lib/property-students";
import { ADMIN_STUDENTS_PERMISSIONS } from "@/lib/students-access";
import { useResolvedRole } from "@/lib/user-role";
import { usePropertyStore } from "@/stores/property-store";

const isStudentFilter = (v: string): v is StudentFilter =>
  (STUDENT_FILTERS as readonly string[]).includes(v);

export const Route = createFileRoute("/_authenticated/admin/students/")({
  head: () => ({ meta: [{ title: "Students — Hostylia" }] }),
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  component: AdminStudentsRoute,
});

/**
 * /admin/students — the same students workspace as a property's Students tab,
 * for the property picked here (kept in sync with the sidebar property switcher).
 */
function AdminStudentsRoute() {
  const { status } = Route.useSearch();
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

  const properties = propertiesQ.data ?? [];
  const property = properties.find((p) => p.id === activePropertyId) ?? properties[0] ?? null;
  const initialFilter = status && isStudentFilter(status) ? status : undefined;

  if (!tenantId || propertiesQ.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-12 rounded-2xl" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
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
            : "Add a property first — students are managed per property."}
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
    <StudentsWorkspace
      // Remount per property so search, filters, pages and open dialogs never leak across.
      key={property.id}
      tenantId={tenantId}
      propertyId={property.id}
      propertySlug={String(property.slug)}
      isPropertyActive={String(property.status).toUpperCase() === "ACTIVE"}
      area="admin"
      permissions={ADMIN_STUDENTS_PERMISSIONS}
      initialFilter={initialFilter}
      headerExtra={
        properties.length > 1 ? (
          <Select value={property.id} onValueChange={setActivePropertyId}>
            <SelectTrigger
              className="h-9 w-full rounded-xl sm:w-60"
              aria-label="Property whose students are shown"
            >
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {properties.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="inline-flex h-9 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
            <Building2 className="h-4 w-4" aria-hidden="true" />
            {property.name}
          </span>
        )
      }
    />
  );
}
