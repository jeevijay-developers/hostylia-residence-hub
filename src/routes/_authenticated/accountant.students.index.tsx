import { createFileRoute } from "@tanstack/react-router";
import { WardenStudentsRoute } from "@/components/students/WardenStudentsPage";

// The same students workspace Admin and Warden use, for the Accountant's own assigned
// property: dues, Record payment and charges follow the finance keys (on by default), the
// rest follows the student keys Admin granted (see accountantStudentsPermissions). There is
// no view guard: since B25 (S3) an Accountant without a student key reads the finance
// directory (name, admission ID, stay, dues; no contact details or guardians) for their own
// property, and one granted a student key reads that property's students rows. RLS and each
// action's server check stay the real boundary.
export const Route = createFileRoute("/_authenticated/accountant/students/")({
  head: () => ({ meta: [{ title: "Students — Hostylia" }] }),
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  component: WardenStudentsRoute,
});
