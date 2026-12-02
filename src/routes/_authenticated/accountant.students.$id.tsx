import { createFileRoute, Navigate } from "@tanstack/react-router";

import { StudentDetailWorkspace } from "@/components/hostel/students/detail/StudentDetailWorkspace";
import { useAccountantPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";

// Student detail for an Accountant granted a student permission — the shared
// student detail workspace in the "accountant" area (actions gated per key inside it).
export const Route = createFileRoute("/_authenticated/accountant/students/$id")({
  head: () => ({ meta: [{ title: "Student — Hostylia" }] }),
  component: AccStudentDetailRoute,
});

function AccStudentDetailRoute() {
  const { id } = Route.useParams();
  const roleQ = useResolvedRole();
  const { can, isLoading } = useAccountantPermissions();
  // The permissions query waits for the role; until both resolve `can()` reads as false.
  if (roleQ.isLoading || isLoading) return null;
  if (!(can("students_create") || can("students_edit") || can("students_delete"))) {
    return <Navigate to="/403" />;
  }
  return <StudentDetailWorkspace key={id} area="accountant" studentId={id} />;
}
