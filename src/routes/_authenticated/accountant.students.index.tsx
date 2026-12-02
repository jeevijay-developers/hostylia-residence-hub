import { createFileRoute } from "@tanstack/react-router";
import { WardenStudentsRoute } from "@/components/students/WardenStudentsPage";

// The same students workspace Admin and Warden use, for the Accountant's own assigned
// property: dues, Record payment and charges follow the finance keys (on by default), the
// rest follows the student keys Admin granted (see accountantStudentsPermissions). Every
// Accountant can read the tenant's students ("students accountant read"), so there is no
// view guard here; RLS and each action's server check stay the real boundary.
export const Route = createFileRoute("/_authenticated/accountant/students/")({
  head: () => ({ meta: [{ title: "Students — Hostylia" }] }),
  validateSearch: (search: Record<string, unknown>): { status?: string } => ({
    status: typeof search.status === "string" ? search.status : undefined,
  }),
  component: WardenStudentsRoute,
});
