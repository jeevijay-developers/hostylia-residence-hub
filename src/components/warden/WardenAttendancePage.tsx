import { useRouterState, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, ShieldOff } from "lucide-react";

import { AttendanceWorkspace } from "@/components/attendance/workspace/AttendanceWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { staffAttendancePermissions } from "@/lib/attendance-access";
import { useMyStaffProperty, useStaffPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { attendanceSearchSchema } from "@/schemas/staff-search";

/**
 * /warden/attendance (and /accountant/attendance, which has always reused this
 * page for an Accountant granted Attendance): the same Attendance workspace
 * Admin uses (AttendanceWorkspace, shared — not duplicated) for the staff
 * member's own assigned property. Actions follow their granted permission keys
 * (staffAttendancePermissions over useStaffPermissions, i.e. the Warden's or
 * the Accountant's resolver); students, counts and blocks follow their
 * block-scoped attendance access (getAttendanceScope). Both routes keep their
 * StaffModuleGuard (attendance_view) and the ?status= deep link.
 */
export function WardenAttendancePage() {
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  // Both routes validate the same attendanceSearchSchema.
  const search = attendanceSearchSchema.safeParse(useSearch({ strict: false }));
  const status = search.success ? search.data.status : undefined;
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(roleQ.data?.userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  const { can, isLoading: permsLoading } = useStaffPermissions();

  const propertyRowQ = useQuery({
    queryKey: ["warden-own-property-row", propertyId, "name"],
    enabled: !!propertyId,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name")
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
      <div className="space-y-5" aria-busy="true" aria-label="Loading attendance">
        <Skeleton className="h-14 rounded-2xl" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    );
  }

  if (roleQ.isError || propQ.isError || propertyRowQ.isError) {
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
  if (!property) {
    return (
      <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
        <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          No property is assigned to your account yet — contact your Hostel Admin.
        </p>
      </div>
    );
  }

  if (!can("attendance_view")) {
    return (
      <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
        <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
        <p className="mt-3 text-sm text-foreground">
          You don't have permission to view attendance. Ask your Hostel Admin for access.
        </p>
      </div>
    );
  }

  return (
    <AttendanceWorkspace
      // Remount per property so filters, pages, selection and dialogs never leak across.
      key={property.id}
      area={isAccountantView ? "accountant" : "warden"}
      propertyId={property.id}
      permissions={staffAttendancePermissions(can)}
      initialStatus={status}
      headerExtra={
        <span className="inline-flex h-10 items-center gap-2 rounded-xl border border-border/80 px-3 text-sm text-muted-foreground">
          <Building2 className="h-4 w-4" aria-hidden="true" />
          {property.name}
        </span>
      }
    />
  );
}
