import { createFileRoute } from "@tanstack/react-router";

import { StudentDetailWorkspace } from "@/components/hostel/students/detail/StudentDetailWorkspace";
import { WardenScreen } from "@/components/warden/ui";

export const Route = createFileRoute("/_authenticated/warden/students/$id")({
  head: () => ({ meta: [{ title: "Student — Hostylia" }] }),
  component: WardenStudentDetailPage,
});

/**
 * No WardenScreen title: the workspace's header renders the student's name as
 * the page <h1> (and its loading / error states supply their own), so adding
 * one here would give the screen two. The top bar shows "Student Details" and
 * the back arrow to /warden/students, so the in-page back link is hidden.
 */
function WardenStudentDetailPage() {
  const { id } = Route.useParams();
  return (
    <WardenScreen width="wide">
      <StudentDetailWorkspace key={id} area="warden" studentId={id} />
    </WardenScreen>
  );
}
