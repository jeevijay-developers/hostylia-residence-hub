import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCw, UserX } from "lucide-react";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import { StudentRefundRequestForm } from "@/components/finance/StudentRefundRequestForm";
import { StudentRefundHistory } from "@/components/finance/StudentRefundHistory";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useResolvedRole } from "@/lib/user-role";
import { useStudentPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/refunds")({
  head: () => ({ meta: [{ title: "Refunds — Hostylia" }] }),
  component: StudentRefundsPage,
});

function StudentRefundsPage() {
  const role = useResolvedRole();
  const userId = role.data?.userId;
  const { can } = useStudentPermissions();
  const q = useQuery({
    queryKey: ["student-self", userId],
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return null;
      // The newest live record, like the student layout's gates: a profile can
      // keep soft-deleted rows, and .maybeSingle() errors on "multiple rows".
      const { data, error } = await supabase
        .from("students")
        .select("id")
        .eq("profile_id", userId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });

  // The top bar shows the title and back button; each state keeps one page heading for screen readers.
  const heading = <h1 className="sr-only">Refunds</h1>;
  const canRequest = can("finance", "edit");

  let content: ReactNode;
  if (role.isLoading || q.isLoading) {
    content = (
      <div
        className="grid gap-4 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start lg:gap-6"
        aria-busy="true"
      >
        <span className="sr-only" role="status">
          Loading your refunds…
        </span>
        <Skeleton className="h-80 w-full rounded-2xl" />
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  } else if (q.isError) {
    content = (
      <div
        role="alert"
        className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4 text-sm")}
      >
        <IconTile icon={AlertCircle} tone="danger" />
        <span className="min-w-0 flex-1 text-muted-foreground">
          We couldn&apos;t load your refunds.
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
          <RotateCw className="h-4 w-4" aria-hidden="true" /> Try again
        </Button>
      </div>
    );
  } else if (!q.data) {
    content = (
      <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
        <IconTile icon={UserX} tone="muted" />
        <p className="text-sm text-muted-foreground">Student profile not linked.</p>
      </div>
    );
  } else {
    content = (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-start lg:gap-6">
        {canRequest ? (
          <StudentRefundRequestForm studentId={q.data.id} />
        ) : (
          <p className="rounded-2xl border border-border/80 bg-card p-4 text-sm text-muted-foreground">
            You don&apos;t have access to submit refund requests.
          </p>
        )}
        <StudentRefundHistory studentId={q.data.id} />
      </div>
    );
  }

  return (
    <StudentModuleGuard module="finance">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {heading}
        {content}
      </div>
    </StudentModuleGuard>
  );
}
