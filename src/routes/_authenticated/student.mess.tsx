import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCw, UserX } from "lucide-react";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import { StudentMessScreen } from "@/components/student/mess/StudentMessScreen";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useStudentPermissions } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/mess")({
  component: StudentMessPage,
});

function StudentMessPage() {
  const role = useResolvedRole();
  const uid = role.data?.userId ?? null;
  const { can } = useStudentPermissions();

  const studentQ = useQuery({
    queryKey: ["me-student-mess", uid],
    enabled: !!uid,
    queryFn: async () => {
      if (!uid) return null;
      // Same row the student layout's gates resolve: the newest live record.
      // A profile can keep soft-deleted rows (visible to the student under RLS),
      // so without these filters .maybeSingle() errors with "multiple rows".
      const { data, error } = await supabase
        .from("students")
        .select("id, tenant_id, property_id")
        .eq("profile_id", uid)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  // Read-tier students see the menus but can't rate — RLS (mf_student_insert →
  // can_student_edit_mess) blocks the insert either way; this only hides the form.
  const canWrite = can("mess", "edit");
  const canViewComplaints = can("complaints", "view");

  let content: ReactNode;
  if (role.isLoading || studentQ.isLoading) {
    content = <MessPageSkeleton />;
  } else if (studentQ.isError) {
    content = (
      <PageMessage
        icon={AlertCircle}
        title="We couldn't load the mess menu."
        action={
          <Button type="button" variant="outline" onClick={() => void studentQ.refetch()}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        }
      />
    );
  } else if (!studentQ.data?.property_id) {
    content = (
      <PageMessage
        icon={UserX}
        title={studentQ.data ? "No hostel linked yet." : "Student profile not linked."}
        description={
          studentQ.data
            ? "The mess menu appears once your hostel office assigns you to a property."
            : "Ask your hostel office to link your account to your student record."
        }
      />
    );
  } else {
    content = (
      <StudentMessScreen
        student={studentQ.data}
        canWrite={canWrite}
        canViewComplaints={canViewComplaints}
      />
    );
  }

  return <StudentModuleGuard module="mess">{content}</StudentModuleGuard>;
}

function MessPageSkeleton() {
  return (
    // Same two-column shape as StudentMessScreen on desktop.
    <div
      className={cn("mx-auto w-full max-w-6xl", parentSplitClasses, "gap-4 sm:gap-5")}
      aria-busy="true"
    >
      <h1 className="sr-only">Mess</h1>
      <div className={parentColumnClasses.side}>
        <Skeleton className="h-40 w-full rounded-3xl" />
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
          ))}
        </div>
      </div>
      <div className={parentColumnClasses.main}>
        <Skeleton className="h-72 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    </div>
  );
}

function PageMessage({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof AlertCircle;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <h1 className="sr-only">Mess</h1>
      <div
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 px-4 py-12 text-center text-sm text-muted-foreground",
        )}
      >
        <Icon className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p className="max-w-sm">{description}</p> : null}
        {action}
      </div>
    </div>
  );
}
