import type { ReactNode } from "react";
import { useRouterState, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Building2, Info, ShieldOff } from "lucide-react";

import { AccountantScreen } from "@/components/accountant/ui/AccountantScreen";
import { StudentsWorkspace } from "@/components/hostel/students/StudentsWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { supabase } from "@/integrations/supabase/client";
import { STUDENT_FILTERS, type StudentFilter } from "@/lib/property-students";
import {
  useAccountantPermissions,
  useMyStaffProperty,
  useWardenPermissions,
} from "@/lib/staff-scope";
import { accountantStudentsPermissions, wardenStudentsPermissions } from "@/lib/students-access";
import { useResolvedRole } from "@/lib/user-role";

const isStudentFilter = (v: string): v is StudentFilter =>
  (STUDENT_FILTERS as readonly string[]).includes(v);

/**
 * /warden/students and /accountant/students (both routes render this): the same
 * students workspace Admin uses (StudentsWorkspace, shared — not duplicated) for
 * the staff member's own assigned property, with actions gated by their real
 * granted permissions — wardenStudentsPermissions over the Warden's resolver,
 * accountantStudentsPermissions over the Accountant's (see students-access.ts).
 */
export function WardenStudentsRoute() {
  const isAccountantView = useRouterState({
    select: (s) => s.location.pathname.startsWith("/accountant/"),
  });
  return <StaffStudentsWorkspace area={isAccountantView ? "accountant" : "warden"} />;
}

/**
 * The staff screen column for both areas (full width — the directory table and its side cards
 * need it): WardenScreen for the Warden, the identical AccountantScreen for the Accountant.
 * `title` gives the sr-only <h1> for states that don't render the workspace (which emits its
 * own under both staff layouts' `PageChromeProvider hideTitle`).
 */
function StaffFrame({
  area,
  title,
  children,
}: {
  area: "warden" | "accountant";
  title?: string;
  children: ReactNode;
}) {
  if (area === "accountant") {
    return (
      <AccountantScreen width="wide" title={title}>
        {children}
      </AccountantScreen>
    );
  }
  return (
    <WardenScreen width="wide" title={title}>
      {children}
    </WardenScreen>
  );
}

/** A Warden's or Accountant's students: the shared workspace for their one assigned property. */
function StaffStudentsWorkspace({ area }: { area: "warden" | "accountant" }) {
  // Both routes validate `?status=` the same way (a string or nothing).
  const search = useSearch({ strict: false });
  const status = typeof search.status === "string" ? search.status : undefined;
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(roleQ.data?.userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  // Each resolver only queries for its own role, so just the matching one runs.
  const warden = useWardenPermissions();
  const accountant = useAccountantPermissions();
  const { can, isLoading: permsLoading } = area === "accountant" ? accountant : warden;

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

  const initialFilter = status && isStudentFilter(status) ? status : undefined;

  const isLoading =
    roleQ.isLoading ||
    permsLoading ||
    (!!roleQ.data?.userId && propQ.isLoading) ||
    (!!propertyId && propertyRowQ.isLoading);

  if (isLoading) {
    return (
      <StaffFrame area={area} title="Students">
        <div className="space-y-5" aria-busy="true" aria-label="Loading students">
          <Skeleton className="h-12 rounded-2xl" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton
                key={i}
                className={i > 1 ? "h-24 rounded-2xl max-sm:hidden" : "h-24 rounded-2xl"}
              />
            ))}
          </div>
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </StaffFrame>
    );
  }

  const isError = roleQ.isError || propQ.isError || propertyRowQ.isError;
  const retry = () => {
    if (roleQ.isError) void roleQ.refetch();
    if (propQ.isError) void propQ.refetch();
    if (propertyRowQ.isError) void propertyRowQ.refetch();
  };
  if (isError) {
    return (
      <StaffFrame area={area} title="Students">
        <WardenErrorState
          title="We couldn't load your property"
          onRetry={retry}
          isRetrying={roleQ.isFetching || propQ.isFetching || propertyRowQ.isFetching}
        />
      </StaffFrame>
    );
  }

  const property = propertyRowQ.data ?? null;
  if (!tenantId || !property) {
    return (
      <StaffFrame area={area} title="Students">
        <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
          <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            No property is assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      </StaffFrame>
    );
  }

  // A Warden reads students through can_view_students (students_view). An Accountant needs no
  // key: "students accountant read" lets every Accountant of the tenant read its students.
  if (area === "warden" && !can("students_view")) {
    return (
      <StaffFrame area={area} title="Students">
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            You don't have permission to view students. Ask your Hostel Admin for access.
          </p>
        </div>
      </StaffFrame>
    );
  }

  const workspace = (
    <StudentsWorkspace
      // Remount per property so search, filters, pages and open dialogs never leak across.
      key={property.id}
      tenantId={tenantId}
      propertyId={property.id}
      propertySlug={String(property.slug)}
      isPropertyActive={String(property.status).toUpperCase() === "ACTIVE"}
      area={area}
      permissions={
        area === "accountant" ? accountantStudentsPermissions(can) : wardenStudentsPermissions(can)
      }
      initialFilter={initialFilter}
    />
  );

  // An Accountant granted students_create still can't add one student at a time (see
  // accountantStudentsPermissions): say why instead of offering a form the server refuses.
  // The workspace renders the screen's sr-only <h1>, so the frame takes no title.
  if (area === "accountant" && can("students_create")) {
    return (
      <StaffFrame area={area}>
        <p className="flex items-start gap-2.5 rounded-2xl border border-info/20 bg-info/5 p-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
          <span>
            Adding a single student also saves their guardian, which only Hostel Admins and Wardens
            can do. Use Bulk import for rows without guardian details, or ask your Hostel Admin.
          </span>
        </p>
        {workspace}
      </StaffFrame>
    );
  }
  // The workspace renders its own sr-only <h1> under the Warden layout.
  return <StaffFrame area={area}>{workspace}</StaffFrame>;
}
