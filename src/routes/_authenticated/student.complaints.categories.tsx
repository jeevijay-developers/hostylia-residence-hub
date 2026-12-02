import { createFileRoute } from "@tanstack/react-router";

import { ComplaintCategoriesScreen } from "@/components/student/complaints/ComplaintCategoriesScreen";
import { ComplaintStudentBoundary } from "@/components/student/complaints/ComplaintStudentBoundary";

export const Route = createFileRoute("/_authenticated/student/complaints/categories")({
  component: ComplaintCategoriesPage,
});

function ComplaintCategoriesPage() {
  return (
    <ComplaintStudentBoundary title="Complaint Categories">
      {(student, access) => <ComplaintCategoriesScreen student={student} access={access} />}
    </ComplaintStudentBoundary>
  );
}
