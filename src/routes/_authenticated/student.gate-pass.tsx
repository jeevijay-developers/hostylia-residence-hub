import { createFileRoute, Outlet } from "@tanstack/react-router";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";

/**
 * Layout for /student/gate-pass (list, index route) and /student/gate-pass/$id
 * (details). It must render <Outlet /> or the dot-nested child routes resolve
 * but never display.
 */
export const Route = createFileRoute("/_authenticated/student/gate-pass")({
  component: StudentGatePassLayout,
});

function StudentGatePassLayout() {
  return (
    <StudentModuleGuard module="gate_passes">
      <Outlet />
    </StudentModuleGuard>
  );
}
