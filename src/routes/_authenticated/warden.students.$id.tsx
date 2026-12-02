import { createFileRoute } from "@tanstack/react-router";

import { StudentDetailWorkspace } from "@/components/hostel/students/detail/StudentDetailWorkspace";

export const Route = createFileRoute("/_authenticated/warden/students/$id")({
  head: () => ({ meta: [{ title: "Student — Hostylia" }] }),
  component: WardenStudentDetailPage,
});

function WardenStudentDetailPage() {
  const { id } = Route.useParams();
  return <StudentDetailWorkspace key={id} area="warden" studentId={id} />;
}
