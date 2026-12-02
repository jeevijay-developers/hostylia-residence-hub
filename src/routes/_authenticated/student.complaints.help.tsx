import { createFileRoute } from "@tanstack/react-router";

import { ComplaintStudentBoundary } from "@/components/student/complaints/ComplaintStudentBoundary";
import { HostelHelpScreen } from "@/components/student/complaints/HostelHelpScreen";

export const Route = createFileRoute("/_authenticated/student/complaints/help")({
  component: HostelHelpPage,
});

function HostelHelpPage() {
  return (
    <ComplaintStudentBoundary title="Hostel Help">
      {(student) => <HostelHelpScreen student={student} />}
    </ComplaintStudentBoundary>
  );
}
