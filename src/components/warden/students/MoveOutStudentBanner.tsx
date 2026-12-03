import { Link } from "@tanstack/react-router";
import { ArrowLeft, UserRound } from "lucide-react";

import { StudentAvatar } from "@/components/hostel/students/StudentStatusPill";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface MoveOutStudentBannerProps {
  studentId: string;
  /** null while loading or when the student can't be read (RLS / deleted). */
  student: { full_name: string; admission_number: string } | null;
  isLoading: boolean;
}

/**
 * Who is being moved out, for the Warden move-out screen. The Warden layout
 * hides the page header (and with it the "name · Admission #" subtitle), and
 * this is an irreversible action, so the student stays visible here, with a
 * 40px link back to their profile (the top bar's back arrow goes to the list).
 */
export function MoveOutStudentBanner({ studentId, student, isLoading }: MoveOutStudentBannerProps) {
  return (
    <div className={cn(softCardClasses, "flex items-center gap-3 p-3 sm:p-4")}>
      {student ? (
        <StudentAvatar id={studentId} name={student.full_name} className="h-11 w-11 text-sm" />
      ) : (
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
          aria-hidden="true"
        >
          <UserRound className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        {isLoading ? (
          <>
            <Skeleton className="h-4 w-36" />
            <Skeleton className="mt-1.5 h-3 w-24" />
          </>
        ) : student ? (
          <>
            <p className="truncate font-medium text-foreground">{student.full_name}</p>
            <p className="truncate text-xs text-muted-foreground">
              Admission #{student.admission_number}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Student details unavailable</p>
        )}
      </div>
      <Button asChild variant="outline" className="h-10 shrink-0 rounded-xl px-3">
        <Link
          to="/warden/students/$id"
          params={{ id: studentId }}
          aria-label={
            student ? `Back to ${student.full_name}'s profile` : "Back to the student's profile"
          }
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Profile
        </Link>
      </Button>
    </div>
  );
}
