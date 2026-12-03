import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ShieldOff } from "lucide-react";

import { AccountantScreen } from "@/components/accountant/ui";
import { StudentDetailWorkspace } from "@/components/hostel/students/detail/StudentDetailWorkspace";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccountantPermissions } from "@/lib/staff-scope";
import { accountantCanOpenStudentProfile } from "@/lib/students-access";
import { cn } from "@/lib/utils";
import { useResolvedRole } from "@/lib/user-role";

// Student detail for an Accountant granted a student permission — the shared
// student detail workspace in the "accountant" area (actions gated per key inside it).
export const Route = createFileRoute("/_authenticated/accountant/students/$id")({
  head: () => ({ meta: [{ title: "Student — Hostylia" }] }),
  component: AccStudentDetailRoute,
});

/**
 * No AccountantScreen title once the workspace renders: its header shows the
 * student's name as the page <h1> (and its loading / error states supply their
 * own sr-only one), so adding one here would give the screen two. The top bar
 * shows "Student Details" and the back arrow to /accountant/students, so the
 * in-page back link is hidden (PageChromeProvider hideTitle).
 */
function AccStudentDetailRoute() {
  const { id } = Route.useParams();
  const roleQ = useResolvedRole();
  const { can, isLoading } = useAccountantPermissions();
  // The permissions query waits for the role; until both resolve `can()` reads as false.
  if (roleQ.isLoading || isLoading) {
    return (
      <AccountantScreen title="Student details">
        <div className="space-y-4" aria-busy="true" aria-label="Loading student">
          <Skeleton className="h-36 w-full rounded-2xl" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </AccountantScreen>
    );
  }
  // Same key check as before (students_create / students_edit / students_delete). The students
  // list, move-out notices, attendance roster and complaints only link here with that key, but a
  // pasted or stale link can still land here: explain the missing access in place, with a way
  // back, instead of bouncing to /403.
  if (!accountantCanOpenStudentProfile(can)) {
    return (
      <AccountantScreen title="Student details">
        <div
          role="alert"
          className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}
        >
          <IconTile icon={ShieldOff} tone="danger" size="lg" shape="circle" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-foreground">You can't open student profiles</p>
            <p className="mx-auto max-w-sm text-sm text-muted-foreground">
              Opening a student's profile needs student access. Ask your Hostel Admin to grant it.
            </p>
          </div>
          <Button asChild variant="outline" className="min-h-10 rounded-xl">
            <Link to="/accountant/students">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to students
            </Link>
          </Button>
        </div>
      </AccountantScreen>
    );
  }
  return (
    <AccountantScreen>
      <StudentDetailWorkspace key={id} area="accountant" studentId={id} />
    </AccountantScreen>
  );
}
