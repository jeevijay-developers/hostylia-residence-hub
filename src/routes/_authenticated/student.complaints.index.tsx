import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

import { ComplaintStudentBoundary } from "@/components/student/complaints/ComplaintStudentBoundary";
import { StudentComplaintsHomeScreen } from "@/components/student/complaints/StudentComplaintsHomeScreen";

export const Route = createFileRoute("/_authenticated/student/complaints/")({
  validateSearch: z.object({
    /** Preselect this category in the new-complaint form (Categories page "Raise" action). */
    // A stale/garbled id is dropped (no category preselected) instead of erroring the page.
    category: z
      .string()
      .optional()
      .transform((v) => (v && z.string().uuid().safeParse(v).success ? v : undefined)),
    /** Scroll to / focus the new-complaint form ("Raise New Complaint" buttons). */
    new: z.boolean().optional(),
  }),
  beforeLoad: ({ search }) => {
    // Old notification deep link (?complaintId=) -> the complaint's details page.
    if (search.complaintId) {
      throw redirect({
        to: "/student/complaints/$id",
        params: { id: search.complaintId },
        search: {},
        replace: true,
      });
    }
  },
  component: StudentComplaintsHomePage,
});

function StudentComplaintsHomePage() {
  const search = Route.useSearch();

  return (
    <ComplaintStudentBoundary title="Complaints">
      {(student, access) => (
        <StudentComplaintsHomeScreen
          student={student}
          access={access}
          categoryId={search.category}
          isComposeRequested={search.new === true}
        />
      )}
    </ComplaintStudentBoundary>
  );
}
