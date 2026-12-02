import { createFileRoute } from "@tanstack/react-router";

import { MyStudentBoundary } from "@/components/student/gate-pass/MyStudentBoundary";
import { StudentGatePassListScreen } from "@/components/student/gate-pass/StudentGatePassListScreen";
import { useStudentPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/student/gate-pass/")({
  component: StudentGatePassPage,
});

function StudentGatePassPage() {
  const { can } = useStudentPermissions();
  // Read-tier students see their passes but no request / cancel actions — RLS
  // (can_student_edit_gate_passes) blocks the writes either way.
  const canWrite = can("gate_passes", "edit");

  return (
    <MyStudentBoundary title="Gate Pass">
      {(studentId) => <StudentGatePassListScreen studentId={studentId} canWrite={canWrite} />}
    </MyStudentBoundary>
  );
}
