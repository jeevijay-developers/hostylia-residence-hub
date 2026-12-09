import type { ReactNode } from "react";
import { AlertCircle, RotateCw, UserX, type LucideIcon } from "lucide-react";

import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStudentSelf } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import type { StudentSelf } from "./create-complaint";
import { useComplaintWriteAccess, type ComplaintWriteAccess } from "./queries";

/**
 * Resolves the signed-in student (id, tenant, property, active allocation) for
 * the complaint screens with loading / error / "not linked" states, then
 * renders `children(student, access)`. `title` is the screen's sr-only h1 while
 * those states show (the top bar shows it visually). `access` mirrors can_student_edit_complaints
 * (permission + verified KYC) — UX only, RLS is the boundary. Same shell as the
 * Gate Pass MyStudentBoundary.
 */
export function ComplaintStudentBoundary({
  title,
  children,
}: {
  title: string;
  children: (student: StudentSelf, access: ComplaintWriteAccess) => ReactNode;
}) {
  const q = useStudentSelf();
  const access = useComplaintWriteAccess(q.data?.id);

  if (q.isLoading) {
    return (
      // Same two-column shape as the complaint screens on desktop.
      <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)} aria-busy="true">
        <h1 className="sr-only">{title}</h1>
        <span className="sr-only">Loading complaints…</span>
        <div className={parentColumnClasses.side}>
          <Skeleton className="h-32 w-full rounded-3xl" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        </div>
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (q.isError) {
    return (
      <BoundaryMessage
        screenTitle={title}
        icon={AlertCircle}
        title="We couldn't load your student profile."
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => void q.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        }
      />
    );
  }

  if (!q.data) {
    return (
      <BoundaryMessage
        screenTitle={title}
        icon={UserX}
        title="Student profile not linked."
        description="Ask your hostel office to link your account to your student record."
      />
    );
  }

  return <>{children(q.data, access)}</>;
}

function BoundaryMessage({
  screenTitle,
  icon: Icon,
  title,
  description,
  action,
}: {
  screenTitle: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <h1 className="sr-only">{screenTitle}</h1>
      <div
        role="status"
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 p-8 text-center text-sm text-muted-foreground",
        )}
      >
        <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p>{description}</p> : null}
        {action}
      </div>
    </div>
  );
}
