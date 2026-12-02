import { createFileRoute } from "@tanstack/react-router";

import { MyStudentBoundary } from "@/components/student/gate-pass/MyStudentBoundary";
import { StudentGatePassDetailsScreen } from "@/components/student/gate-pass/StudentGatePassDetailsScreen";
import { useStudentPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/student/gate-pass/$id")({
  component: StudentGatePassDetailsPage,
});

function StudentGatePassDetailsPage() {
  const { id } = Route.useParams();
  const { can } = useStudentPermissions();
  // QR issue and cancel are write actions; read-tier students only see the details.
  const canWrite = can("gate_passes", "edit");

  return (
    <MyStudentBoundary title="Gate Pass Details">
      {(studentId) => (
        <StudentGatePassDetailsScreen studentId={studentId} passId={id} canWrite={canWrite} />
      )}
    </MyStudentBoundary>
  );
}
