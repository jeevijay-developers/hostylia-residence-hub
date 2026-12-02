import { createFileRoute } from "@tanstack/react-router";

import { ComplaintDetailsScreen } from "@/components/student/complaints/ComplaintDetailsScreen";
import { ComplaintStudentBoundary } from "@/components/student/complaints/ComplaintStudentBoundary";

export const Route = createFileRoute("/_authenticated/student/complaints/$id")({
  component: ComplaintDetailsPage,
});

function ComplaintDetailsPage() {
  const { id } = Route.useParams();

  return (
    <ComplaintStudentBoundary title="Complaint Details">
      {(student, access) => (
        <ComplaintDetailsScreen student={student} access={access} complaintId={id} />
      )}
    </ComplaintStudentBoundary>
  );
}
