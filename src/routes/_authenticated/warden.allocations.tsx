import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { ArrowLeft, ShieldOff } from "lucide-react";

import { AllocationWorkspace } from "@/components/hostel/allocation/AllocationWorkspace";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { wardenAllocationPermissions } from "@/lib/allocation-access";
import { useResolvedRole } from "@/lib/user-role";
import { useMyStaffProperty, useWardenPermissions } from "@/lib/staff-scope";

const searchSchema = z.object({
  /** Preselects a student (e.g. "Allocate Bed" on Warden → Student details). */
  student: z.string().uuid().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/warden/allocations")({
  head: () => ({ meta: [{ title: "Room Allocation — Hostylia" }] }),
  validateSearch: searchSchema,
  component: WardenAllocationsPage,
});

const SCREEN_TITLE = "Room Allocation";

/**
 * The same Room Allocation workspace Admin uses (shared, not duplicated) for the
 * Warden's assigned property, with actions gated by their granted permissions (see
 * wardenAllocationPermissions). Guarded separately from /admin/allocations (which stays
 * HOSTEL_ADMIN-only) so this doesn't widen access to the rest of the Admin section.
 *
 * The top bar shows the title and the back arrow (to the Daily Brief); the only in-page
 * link left is the contextual "Back to student" when arriving from a student's profile.
 */
function WardenAllocationsPage() {
  const { student } = Route.useSearch();
  const roleQ = useResolvedRole();
  const tenantId = roleQ.data?.tenantId ?? null;
  const propQ = useMyStaffProperty(roleQ.data?.userId, undefined, tenantId);
  const { can, isLoading: permsLoading } = useWardenPermissions();

  const isLoading = roleQ.isLoading || permsLoading || (!!roleQ.data?.userId && propQ.isLoading);

  if (isLoading) {
    return (
      <WardenScreen width="wide" title={SCREEN_TITLE}>
        <div className="space-y-5" aria-busy="true" aria-label="Loading room allocation">
          <Skeleton className="h-10 rounded-xl" />
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton
                key={i}
                className={i > 1 ? "h-24 rounded-2xl max-sm:hidden" : "h-24 rounded-2xl"}
              />
            ))}
          </div>
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }

  if (!can("allocations_view")) {
    return (
      <WardenScreen width="wide" title={SCREEN_TITLE}>
        <StudentBackLink studentId={student} />
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            Access denied — you don't have permission to view allocations.
          </p>
        </div>
      </WardenScreen>
    );
  }

  if (roleQ.isError || propQ.isError) {
    return (
      <WardenScreen width="wide" title={SCREEN_TITLE}>
        <StudentBackLink studentId={student} />
        <WardenErrorState
          title="We couldn't load your property"
          onRetry={() => {
            if (roleQ.isError) void roleQ.refetch();
            if (propQ.isError) void propQ.refetch();
          }}
          isRetrying={roleQ.isFetching || propQ.isFetching}
        />
      </WardenScreen>
    );
  }

  // AllocationWorkspace renders the sr-only <h1> itself under the Warden layout.
  return (
    <WardenScreen width="wide">
      <StudentBackLink studentId={student} />
      {/* Keyed by student so following a second "Allocate Bed" link re-opens the dialog. */}
      <AllocationWorkspace
        key={student ?? "none"}
        area="warden"
        propertyId={propQ.data ?? null}
        permissions={wardenAllocationPermissions(can)}
        initialStudentId={student}
      />
    </WardenScreen>
  );
}

/** Return link to the student whose "Assign / Change bed" opened this page (if any). */
function StudentBackLink({ studentId }: { studentId?: string }) {
  if (!studentId) return null;
  return (
    <Button asChild variant="ghost" className="-ml-2 h-10 rounded-xl px-3">
      <Link to="/warden/students/$id" params={{ id: studentId }}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to student
      </Link>
    </Button>
  );
}
