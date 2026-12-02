import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { AllocationWorkspace } from "@/components/hostel/allocation/AllocationWorkspace";
import { ADMIN_ALLOCATION_PERMISSIONS } from "@/lib/allocation-access";
import { usePropertyStore } from "@/stores/property-store";

const searchSchema = z.object({
  /** Preselects a student (e.g. "Assign bed / Change bed" on the Students tab): opens the
   * allocate dialog, which switches to Swap when they already hold a bed. */
  student: z.string().uuid().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/admin/allocations")({
  head: () => ({ meta: [{ title: "Room Allocation — Hostylia" }] }),
  validateSearch: searchSchema,
  component: AdminAllocationsPage,
});

function AdminAllocationsPage() {
  const { student } = Route.useSearch();
  const propertyId = usePropertyStore((s) => s.activePropertyId);
  // Keyed by student so following a second "Change room" link re-opens the dialog for them.
  return (
    <AllocationWorkspace
      key={student ?? "none"}
      area="admin"
      propertyId={propertyId}
      permissions={ADMIN_ALLOCATION_PERMISSIONS}
      initialStudentId={student}
    />
  );
}
