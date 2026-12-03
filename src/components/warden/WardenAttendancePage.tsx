import { useRouterState, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AttendanceWorkspace } from "@/components/attendance/workspace/AttendanceWorkspace";
import {
  NoPermissionState,
  NoPropertyState,
  StaffScreenSkeleton,
} from "@/components/warden/attendance/StaffScreenStates";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { supabase } from "@/integrations/supabase/client";
import { staffAttendancePermissions } from "@/lib/attendance-access";
import { useMyStaffProperty, useStaffPermissions } from "@/lib/staff-scope";
import { accountantCanOpenStudentProfile } from "@/lib/students-access";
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
 *
 * Phones (Warden and Accountant) get the workspace's `mobileFirst` layout: one
 * row [report month | Mark Attendance], the day summary card (it scrolls with
 * the page and replaces the KPI tiles and today's donut, which are lg+ only),
 * then the roster — day picker and search in one 60 / 40 row, large
 * Present / Absent / Late toggles where marking is allowed, a one-row pager —
 * before the trend chart; under both staff layouts the in-page title is sr-only
 * (the top bar shows it). The property name is not repeated on screen: staff work in one
 * property.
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
      <WardenScreen title="Attendance" width="wide">
        <StaffScreenSkeleton label="Loading attendance" />
      </WardenScreen>
    );
  }

  if (roleQ.isError || propQ.isError || propertyRowQ.isError) {
    return (
      <WardenScreen title="Attendance" width="wide">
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
  if (!property) {
    return (
      <WardenScreen title="Attendance" width="wide">
        <NoPropertyState />
      </WardenScreen>
    );
  }

  if (!can("attendance_view")) {
    return (
      <WardenScreen title="Attendance" width="wide">
        <NoPermissionState what="attendance" />
      </WardenScreen>
    );
  }

  // No WardenScreen title here: the workspace header renders the screen's
  // (sr-only under the Warden layout) <h1> itself.
  return (
    <WardenScreen width="wide">
      <AttendanceWorkspace
        // Remount per property so filters, pages, selection and dialogs never leak across.
        key={property.id}
        area={isAccountantView ? "accountant" : "warden"}
        propertyId={property.id}
        permissions={staffAttendancePermissions(can, {
          // An Accountant reaches /accountant/students/$id only with a student key.
          canOpenStudent: !isAccountantView || accountantCanOpenStudentProfile(can),
        })}
        initialStatus={status}
        // Phones (Warden and Accountant): day summary + roster first. From lg it is the
        // default layout. Mark / clear controls still follow `permissions`.
        mobileFirst
      />
    </WardenScreen>
  );
}
