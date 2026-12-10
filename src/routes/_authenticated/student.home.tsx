import { createFileRoute, type LinkProps } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  CircleAlert,
  CreditCard,
  MessageSquarePlus,
  RotateCw,
  Ticket,
  UserX,
  Utensils,
  type LucideIcon,
} from "lucide-react";

import { AttendanceLeaveSummary } from "@/components/attendance/AttendanceLeaveSummary";
import { HomeGreeting } from "@/components/student/home/HomeGreeting";
import {
  FeesDueTile,
  GatePassTile,
  RoomBedTile,
  TodaysMessTile,
} from "@/components/student/home/HomeStatTiles";
import { NoticeBoardSection } from "@/components/student/home/NoticeBoardSection";
import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import {
  IconTile,
  QuickActionGrid,
  QuickActionTile,
  SectionTitle,
  softCardClasses,
} from "@/components/student/ui";
import { GiveNoticeAction, MoveOutNoticeStatusCard } from "@/components/students/GiveNotice";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useKycComplete } from "@/lib/kyc";
import { useStudentSelf } from "@/lib/complaint";
import { useStudentPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/student/home")({
  component: StudentHomePage,
});

// Same statuses/select shape as student.profile.tsx's "my-current-allocation"
// query — shares its cache entry instead of inventing a new data shape.
const OPEN_ALLOCATION_STATUSES = [
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVE_OUT_INSPECTION",
  "PENDING_AGREEMENT",
  "PENDING_PAYMENT",
];

function StudentHomePage() {
  const student = useStudentSelf();
  const studentId = student.data?.id ?? null;
  const propertyId = student.data?.property_id ?? null;
  const tenantId = student.data?.tenant_id ?? null;
  const { complete: kycComplete, isLoading: kycLoading } = useKycComplete(studentId);
  const { can } = useStudentPermissions();

  const allocQ = useQuery({
    queryKey: ["my-current-allocation", studentId],
    enabled: !!studentId,
    queryFn: async () => {
      if (!studentId) return null;
      const { data, error } = await supabase
        .from("allocations")
        .select(
          "id, status, bed:beds(code, room:rooms(room_number), floor:floors(name, floor_number), block:blocks(name))",
        )
        .eq("student_id", studentId)
        .in("status", OPEN_ALLOCATION_STATUSES)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  // Visibility of each tile/section is decided once, so the grids can size
  // themselves to what actually renders (no half-empty rows for new students).
  const showFees = kycComplete && can("finance", "view");
  const showGatePass = kycComplete && can("gate_passes", "view");
  const showMess = kycComplete && can("mess", "view");
  const showAttendance = kycComplete && can("attendance", "view");
  // Notice content is KYC-gated: no board (or preview) until verified.
  const showNotices = kycComplete;
  const showComplaints = kycComplete && can("complaints", "view");
  const tileCount = 1 + Number(showFees) + Number(showGatePass) + Number(showMess);

  const bed = allocQ.data?.bed as
    { code: string; room: { room_number: string } | null } | null | undefined;
  const allocationId = allocQ.data?.id ?? null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-7">
      {/* Waits for the student record too, so the notice doesn't flash while it loads. */}
      {!student.isLoading && !kycLoading && !kycComplete && (
        <KycGateNotice message="Complete your KYC to access this feature." />
      )}

      <HomeGreeting />

      {student.isLoading ? (
        <HomeLoadingSkeleton />
      ) : student.isError ? (
        <div
          role="alert"
          className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4 text-sm")}
        >
          <IconTile icon={CircleAlert} tone="danger" />
          <span className="min-w-0 flex-1 text-muted-foreground">
            Couldn&apos;t load your student record.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => void student.refetch()}>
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
        <>
          <div className={cn("grid gap-3 lg:gap-4", TILE_GRID_CLASSES[tileCount])}>
            <RoomBedTile
              roomNumber={bed?.room?.room_number ?? null}
              bedCode={bed?.code ?? null}
              isLoading={allocQ.isLoading}
              isError={allocQ.isError}
              onRetry={() => void allocQ.refetch()}
              action={
                allocationId ? (
                  // GiveNoticeAction carries its own top margin; the tile already spaces it.
                  <div className="[&>*]:mt-0">
                    <GiveNoticeAction allocationId={allocationId} />
                  </div>
                ) : undefined
              }
            />
            {showFees && <FeesDueTile studentId={studentId} />}
            {showGatePass && <GatePassTile studentId={studentId} />}
            {showMess && <TodaysMessTile propertyId={propertyId} />}
          </div>

          {allocationId && <MoveOutNoticeStatusCard allocationId={allocationId} />}

          {(showAttendance || showNotices) && (
            // Desktop: notices fill the main column; attendance and the quick
            // actions sit in the side column (the parent Home split). Phones
            // keep the old order: attendance, then notices.
            <div className={cn(parentSplitClasses, "gap-7 lg:gap-6")}>
              <div className={parentColumnClasses.side}>
                {showAttendance && <AttendanceLeaveSummary studentId={studentId} />}
                <HomeQuickActions
                  showFees={showFees}
                  showGatePass={showGatePass}
                  showMess={showMess}
                  showComplaints={showComplaints}
                />
              </div>
              {showNotices && (
                <div className={parentColumnClasses.main}>
                  <NoticeBoardSection tenantId={tenantId} propertyId={propertyId} />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Column classes by number of visible stat tiles (Room/Bed is always shown).
 * A lone tile spans the row; three tiles put the odd one full-width on phones
 * and use three columns on desktop, so no row is left with an empty gap.
 */
const TILE_GRID_CLASSES: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1",
  4: "grid-cols-2 lg:grid-cols-4",
};

interface HomeAction {
  key: string;
  icon: LucideIcon;
  label: string;
  to: LinkProps["to"];
}

/**
 * Desktop-only shortcuts under the attendance card (phones already have the
 * bottom nav for these). Each one follows the same module + KYC visibility as
 * the stat tiles, and the grid is sized to the visible count.
 */
function HomeQuickActions({
  showFees,
  showGatePass,
  showMess,
  showComplaints,
}: {
  showFees: boolean;
  showGatePass: boolean;
  showMess: boolean;
  showComplaints: boolean;
}) {
  const actions: HomeAction[] = [];
  if (showGatePass) {
    actions.push({ key: "gate", icon: Ticket, label: "Gate Pass", to: "/student/gate-pass" });
  }
  if (showComplaints) {
    actions.push({
      key: "complaint",
      icon: MessageSquarePlus,
      label: "Raise Complaint",
      to: "/student/complaints",
    });
  }
  if (showFees) {
    actions.push({ key: "fees", icon: CreditCard, label: "Pay Fees", to: "/student/fees" });
  }
  if (showMess) {
    actions.push({ key: "mess", icon: Utensils, label: "Mess Menu", to: "/student/mess" });
  }
  if (actions.length === 0) return null;

  return (
    <section aria-labelledby="home-quick-actions-heading" className="hidden space-y-3 lg:block">
      <SectionTitle id="home-quick-actions-heading" title="Quick actions" />
      <QuickActionGrid
        label="Quick actions"
        className={actions.length === 1 ? "grid-cols-1" : "grid-cols-2"}
      >
        {actions.map((a, i) => (
          <QuickActionTile key={a.key} icon={a.icon} label={a.label} to={a.to} isActive={i === 0} />
        ))}
      </QuickActionGrid>
    </section>
  );
}

function HomeLoadingSkeleton() {
  return (
    <div className="space-y-7" role="status" aria-busy="true">
      <span className="sr-only">Loading your dashboard</span>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={cn(softCardClasses, "space-y-3 p-4")}>
            <Skeleton className="h-11 w-11 rounded-xl" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
        ))}
      </div>
      {/* Same split as the loaded page: attendance beside the notice board on desktop. */}
      <div className={cn(parentSplitClasses, "gap-7 lg:gap-6")}>
        <div className={parentColumnClasses.side}>
          <Skeleton className="h-60 w-full rounded-2xl" />
        </div>
        <div className={parentColumnClasses.main}>
          <Skeleton className="h-6 w-36" />
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[76px] w-full rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}
