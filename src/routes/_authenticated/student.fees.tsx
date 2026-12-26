import type { ReactNode } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCw, UserX } from "lucide-react";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import { StudentFeesScreen } from "@/components/student/fees/StudentFeesScreen";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { feesReturnSearchSchema } from "@/lib/easebuzz-result";
import { useResolvedRole } from "@/lib/user-role";
import { useStudentPermissions } from "@/lib/staff-scope";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/fees")({
  validateSearch: feesReturnSearchSchema,
  component: StudentFeesPage,
});

function StudentFeesPage() {
  const { payment } = Route.useSearch();
  const navigate = Route.useNavigate();
  const role = useResolvedRole();
  const userId = role.data?.userId;
  const { can } = useStudentPermissions();
  const q = useQuery({
    queryKey: ["student-self", userId],
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return null;
      // Same row the student layout's gates resolve: the newest live record. A
      // profile can keep soft-deleted rows (visible to the student under RLS),
      // so without these filters .maybeSingle() errors with "multiple rows".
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

  // Read-tier students see their fees but no Pay actions — RLS blocks the
  // payment_orders insert either way; this only hides the buttons.
  const canPay = can("finance", "edit");

  let content: ReactNode;
  if (role.isLoading || q.isLoading) {
    content = <FeesPageSkeleton />;
  } else if (q.isError) {
    content = (
      <PageMessage
        icon={AlertCircle}
        title="We couldn't load your fees."
        action={
          <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
        }
      />
    );
  } else if (!q.data) {
    content = (
      <PageMessage
        icon={UserX}
        title="Student profile not linked."
        description="Ask your hostel office to link your account to your student record."
      />
    );
  } else {
    content = (
      <StudentFeesScreen
        studentId={q.data.id}
        canPay={canPay}
        returnedPayment={payment}
        onReturnHandled={() => void navigate({ search: {}, replace: true })}
      />
    );
  }

  return (
    <StudentModuleGuard module="finance">
      {/* The app top bar shows "Fees" with a back button; keep one h1 for screen readers. */}
      <h1 className="sr-only">Fees</h1>
      {content}
    </StudentModuleGuard>
  );
}

/** Same two-column shape as StudentFeesScreen (hero + actions beside the invoice list). */
function FeesPageSkeleton() {
  return (
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)} aria-busy="true">
      <div className={parentColumnClasses.side}>
        <Skeleton className="h-36 w-full rounded-3xl" />
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-28" />
          ))}
        </div>
      </div>
      <div className={parentColumnClasses.main}>
        <Skeleton className="h-96 w-full rounded-2xl" />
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
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/70 bg-card px-4 py-12 text-center shadow-card-ambient">
        <Icon className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium text-foreground">{title}</p>
        {description ? (
          <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
        ) : null}
        {action}
      </div>
    </div>
  );
}
