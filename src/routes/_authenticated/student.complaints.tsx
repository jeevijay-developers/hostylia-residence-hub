import { createFileRoute, Outlet } from "@tanstack/react-router";
import { z } from "zod";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";

/**
 * Layout for the student Complaints module: home (index), /my, /categories,
 * /help and /$id (details). It must render <Outlet /> or the dot-nested child
 * routes resolve but never display.
 *
 * `complaintId` stays on the layout so notification deep links
 * (`{ to: "/student/complaints", search: { complaintId } }`) keep type-checking;
 * the index route redirects them to /student/complaints/$id.
 */
export const Route = createFileRoute("/_authenticated/student/complaints")({
  validateSearch: z.object({ complaintId: z.string().uuid().optional() }),
  component: StudentComplaintsLayout,
});

function StudentComplaintsLayout() {
  return (
    <StudentModuleGuard module="complaints">
      <Outlet />
    </StudentModuleGuard>
  );
}
