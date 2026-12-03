import { Building2, ShieldOff, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Whole-screen states shared by the staff Attendance and Complaints screens
 * (Warden + Accountant): loading skeleton, "no property assigned" and
 * "permission removed". Candidates to move into @/components/warden/ui.
 */

export function StaffScreenSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-label={label}>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
        <Skeleton className="h-10 w-40 rounded-xl" />
        <Skeleton className="h-10 w-32 rounded-xl" />
        <Skeleton className="h-10 w-36 rounded-xl max-sm:w-full" />
      </div>
      <Skeleton className="h-24 rounded-2xl lg:hidden" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className={cn("h-24 rounded-2xl", i >= 2 && "max-sm:hidden")} />
        ))}
      </div>
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  );
}

function StateCard({
  icon,
  tone,
  title,
  description,
  isAlert = false,
}: {
  icon: LucideIcon;
  tone: StudentTone;
  title: string;
  description: string;
  isAlert?: boolean;
}) {
  return (
    <div
      role={isAlert ? "alert" : undefined}
      className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}
    >
      <IconTile icon={icon} tone={tone} size="lg" shape="circle" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export function NoPropertyState() {
  return (
    <StateCard
      icon={Building2}
      tone="muted"
      title="No property assigned yet"
      description="Your account isn't linked to a property yet. Contact your Hostel Admin."
    />
  );
}

export function NoPermissionState({ what }: { what: string }) {
  return (
    <StateCard
      icon={ShieldOff}
      tone="danger"
      title={`You can't view ${what}`}
      description={`You don't have permission to view ${what}. Ask your Hostel Admin for access.`}
      isAlert
    />
  );
}
