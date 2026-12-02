import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarPlus, ChartNoAxesColumn, RotateCw } from "lucide-react";

import { CalendarIllustration, SectionTitle, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

interface MonthlySummary {
  attendance_pct: number | null;
  marked_days: number;
}

function currentMonthStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Student Home: this month's attendance % plus shortcuts into the existing
 * /student/attendance page (report + Request Leave form). The % comes from
 * v_attendance_monthly_summary — the same view and query key as
 * MonthlyAttendanceReport — so Late counts as Present and approved leave is
 * excluded; nothing is recalculated here.
 */
export function AttendanceLeaveSummary({ studentId }: { studentId: string }) {
  const monthStart = currentMonthStart();
  const q = useQuery({
    queryKey: ["attendance-monthly-summary", studentId, monthStart],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_attendance_monthly_summary" as never)
        .select("*")
        .eq("student_id", studentId)
        .eq("month", monthStart)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as MonthlySummary | null;
    },
  });

  const pct = q.data?.attendance_pct ?? null;
  let hint = "Late counts as present · approved leave is not counted.";
  if (q.isError) {
    hint = "Attendance is unavailable right now.";
  } else if (!q.isLoading && !q.data) {
    hint = "No attendance recorded yet this month.";
  } else if (!q.isLoading && pct === null) {
    hint = "No present or absent days recorded yet this month.";
  }
  const hasPct = !q.isLoading && !q.isError && pct !== null;

  return (
    <section aria-labelledby="attendance-leave-heading" className="space-y-3">
      <SectionTitle id="attendance-leave-heading" title="Attendance & Leave" />
      <div className={cn(softCardClasses, "p-5")}>
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-base font-bold tracking-tight text-foreground sm:text-lg">
              Monthly Attendance
            </h3>
            {q.isLoading ? (
              <div className="mt-2 space-y-2" aria-busy="true">
                <Skeleton className="h-8 w-20" />
                <Skeleton className="h-4 w-44 max-w-full" />
              </div>
            ) : (
              <>
                {hasPct ? (
                  <p className="mt-1 font-display text-3xl font-bold tracking-tight text-foreground">
                    {pct}%
                  </p>
                ) : null}
                <p className="mt-1 text-sm text-muted-foreground">{hint}</p>
                {q.isError ? (
                  <button
                    type="button"
                    onClick={() => void q.refetch()}
                    // Visual pill stays small; the transparent ::after extends the hit area to ~40px tall.
                    className="relative mt-3 inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive transition-colors after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry
                  </button>
                ) : null}
              </>
            )}
          </div>
          <CalendarIllustration className="hidden h-24 w-28 shrink-0 text-primary min-[360px]:block sm:h-28 sm:w-36" />
        </div>
        {/* Stacks below ~380px so "View Attendance" never clips on small phones. */}
        <div className="mt-5 grid grid-cols-1 gap-3 min-[380px]:grid-cols-2">
          <Button asChild className="min-h-11 rounded-xl px-2">
            <Link to="/student/attendance" hash="leave-request">
              <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Request Leave
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="min-h-11 rounded-xl border-primary/40 px-2 text-primary hover:bg-primary/5 hover:text-primary"
          >
            <Link to="/student/attendance">
              <ChartNoAxesColumn className="h-4 w-4" aria-hidden="true" /> View Attendance
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
