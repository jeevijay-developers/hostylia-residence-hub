import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCw, UserX } from "lucide-react";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import {
  NOTICES_PAGE_CLASSES,
  NoticeListSkeleton,
  StudentNoticesScreen,
} from "@/components/student/notices/StudentNoticesScreen";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/notices")({
  component: StudentNoticesPage,
});

function StudentNoticesPage() {
  const scopeQ = useQuery({
    queryKey: ["student-notices-scope"],
    queryFn: async () => {
      // Stored session: no Auth-server round-trip (RLS still limits the row to the caller's own).
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) return null;
      // Same row the student layout's gates resolve: the newest live record. A
      // profile can keep soft-deleted rows, so without these filters
      // .maybeSingle() errors with "multiple rows".
      const { data, error } = await supabase
        .from("students")
        .select("tenant_id, property_id")
        .eq("profile_id", uid)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  let content: ReactNode;
  if (scopeQ.isLoading) {
    content = (
      <div className={NOTICES_PAGE_CLASSES} aria-busy="true">
        <h1 className="sr-only">Notices</h1>
        {/* Search + priority tabs: stacked on phones, one row on desktop (as loaded). */}
        <div className="space-y-3 lg:grid lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-4 lg:space-y-0">
          <Skeleton className="h-12 w-full rounded-2xl" />
          <Skeleton className="h-12 w-full rounded-2xl" />
        </div>
        <NoticeListSkeleton />
      </div>
    );
  } else if (scopeQ.isError) {
    content = (
      <PageMessage
        icon={AlertCircle}
        isAlert
        title="We couldn't load your notices."
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            disabled={scopeQ.isFetching}
            onClick={() => void scopeQ.refetch()}
          >
            <RotateCw
              className={cn("h-4 w-4", scopeQ.isFetching && "animate-spin")}
              aria-hidden="true"
            />
            Try again
          </Button>
        }
      />
    );
  } else if (!scopeQ.data?.tenant_id || !scopeQ.data.property_id) {
    content = (
      <PageMessage
        icon={UserX}
        title={scopeQ.data ? "No hostel linked yet." : "Student profile not linked."}
        description={
          scopeQ.data
            ? "Notices appear once your hostel office assigns you to a property."
            : "Ask your hostel office to link your account to your student record."
        }
      />
    );
  } else {
    content = (
      <StudentNoticesScreen tenantId={scopeQ.data.tenant_id} propertyId={scopeQ.data.property_id} />
    );
  }

  return <StudentModuleGuard module="notices">{content}</StudentModuleGuard>;
}

function PageMessage({
  icon: Icon,
  title,
  description,
  action,
  isAlert = false,
}: {
  icon: typeof AlertCircle;
  title: string;
  description?: string;
  action?: ReactNode;
  isAlert?: boolean;
}) {
  return (
    <div className={NOTICES_PAGE_CLASSES}>
      <h1 className="sr-only">Notices</h1>
      <div
        role={isAlert ? "alert" : undefined}
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 px-4 py-12 text-center text-sm text-muted-foreground",
        )}
      >
        <Icon
          className={cn("h-7 w-7", isAlert ? "text-destructive" : "text-muted-foreground")}
          aria-hidden="true"
        />
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p className="max-w-sm">{description}</p> : null}
        {action}
      </div>
    </div>
  );
}
