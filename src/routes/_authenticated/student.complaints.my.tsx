import { createFileRoute } from "@tanstack/react-router";

import { ComplaintStudentBoundary } from "@/components/student/complaints/ComplaintStudentBoundary";
import { MyComplaintsScreen } from "@/components/student/complaints/MyComplaintsScreen";

export const Route = createFileRoute("/_authenticated/student/complaints/my")({
  component: MyComplaintsPage,
});

function MyComplaintsPage() {
  return (
    <ComplaintStudentBoundary title="My Complaints">
      {(student, access) => <MyComplaintsScreen student={student} access={access} />}
    </ComplaintStudentBoundary>
  );
}
