import { createFileRoute } from "@tanstack/react-router";

import { StudentDetailWorkspace } from "@/components/hostel/students/detail/StudentDetailWorkspace";

export const Route = createFileRoute("/_authenticated/admin/students/$id/")({
  head: () => ({ meta: [{ title: "Student — Hostylia" }] }),
  component: AdminStudentDetailPage,
});

function AdminStudentDetailPage() {
  const { id } = Route.useParams();
  // Keyed by student so dialogs / tab state never carry over between profiles.
  return <StudentDetailWorkspace key={id} area="admin" studentId={id} />;
}
