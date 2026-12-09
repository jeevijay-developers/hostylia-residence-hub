import { createFileRoute } from "@tanstack/react-router";
import { CircleAlert, RotateCw, UserX } from "lucide-react";
import { z } from "zod";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import { currentMonthIst } from "@/components/parent/attendance/attendance-format";
import {
  StudentAttendanceScreen,
  StudentAttendanceSkeleton,
} from "@/components/student/attendance/StudentAttendanceScreen";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { useStudentSelf } from "@/lib/complaint";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/attendance")({
  // `month` ("YYYY-MM") keeps the selected month in the URL (back / share / refresh),
  // exactly like /parent/attendance.
  validateSearch: z.object({
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional()
      .catch(undefined),
  }),
  component: StudentAttendancePage,
});

function StudentAttendancePage() {
  const student = useStudentSelf();
  const { month: searchMonth } = Route.useSearch();
  const navigate = Route.useNavigate();
  const maxMonth = currentMonthIst();
  // No attendance exists in the future: clamp a future month to the current one.
  const month = searchMonth && searchMonth <= maxMonth ? searchMonth : maxMonth;

  const setMonth = (next: string) => {
    void navigate({
      search: (prev) => ({ ...prev, month: next === maxMonth ? undefined : next }),
      replace: true,
      // Stepping the month keeps the reader where they are (no jump to the top).
      resetScroll: false,
    });
  };

  const studentId = student.data?.id ?? null;

  return (
    <StudentModuleGuard module="attendance">
      <div className="mx-auto w-full max-w-6xl space-y-5">
        {/* The top bar shows the title and back button; this keeps one page heading for screen readers. */}
        <h1 className="sr-only">Attendance</h1>
        {student.isLoading ? (
          <StudentAttendanceSkeleton />
        ) : student.isError ? (
          <div
            role="alert"
            className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4 text-sm")}
          >
            <IconTile icon={CircleAlert} tone="danger" />
            <span className="min-w-0 flex-1 text-muted-foreground">
              Couldn&apos;t load your student record.
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void student.refetch()}
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" /> Retry
            </Button>
          </div>
        ) : !studentId ? (
          <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
            <IconTile icon={UserX} tone="muted" />
            <p className="text-sm text-muted-foreground">
              No student record is linked to your account yet.
            </p>
          </div>
        ) : (
          <StudentAttendanceScreen
            studentId={studentId}
            month={month}
            maxMonth={maxMonth}
            onMonthChange={setMonth}
          />
        )}
      </div>
    </StudentModuleGuard>
  );
}
