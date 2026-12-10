import type { ReactNode } from "react";
import { AlertCircle, RotateCw, UserX } from "lucide-react";

import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useMyStudent } from "./queries";

/**
 * Resolves the signed-in student's id for the gate-pass screens, with loading,
 * error and "not linked" states, then renders `children(studentId)`. `title` is
 * the screen's sr-only h1 while those states show (the top bar shows it visually).
 */
export function MyStudentBoundary({
  title,
  children,
}: {
  title: string;
  children: (studentId: string) => ReactNode;
}) {
  const q = useMyStudent();

  if (q.isLoading) {
    return (
      // Same two-column shape as the gate-pass screens on desktop.
      <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)} aria-busy="true">
        <h1 className="sr-only">{title}</h1>
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-32 w-full rounded-3xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
        <div className={parentColumnClasses.side}>
          <div className="grid grid-cols-4 gap-2 sm:gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
            ))}
          </div>
          <Skeleton className="h-48 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (q.isError) {
    return (
      <Message
        screenTitle={title}
        icon={AlertCircle}
        title="We couldn't load your student profile."
        action={
          <Button type="button" variant="outline" onClick={() => void q.refetch()}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        }
      />
    );
  }

  if (!q.data) {
    return (
      <Message
        screenTitle={title}
        icon={UserX}
        title="Student profile not linked."
        description="Ask your hostel office to link your account to your student record."
      />
    );
  }

  return <>{children(q.data.id)}</>;
}

function Message({
  screenTitle,
  icon: Icon,
  title,
  description,
  action,
}: {
  screenTitle: string;
  icon: typeof AlertCircle;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <h1 className="sr-only">{screenTitle}</h1>
      <div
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
