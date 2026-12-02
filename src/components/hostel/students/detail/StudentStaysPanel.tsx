import {
  BedDouble,
  Bell,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Clock,
  DoorOpen,
  FileSignature,
  type LucideIcon,
} from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate } from "@/lib/ist";
import {
  stayLocation,
  useAllocationFeePlans,
  type useStudentAllocations,
} from "@/lib/student-detail";
import type { StudentDetailPermissions } from "@/lib/student-detail-access";
import { formatRupees } from "@/lib/student-placement";
import { toneClasses, type SemanticTone } from "@/lib/utils";

import { DetailEmpty, DetailPill, DetailSectionError } from "./StudentDetailUi";

const ALLOCATION_STATUS: Record<string, { label: string; icon: LucideIcon; tone: SemanticTone }> = {
  PENDING_AGREEMENT: { label: "Pending agreement", icon: FileSignature, tone: "warning" },
  PENDING_PAYMENT: { label: "Pending payment", icon: Clock, tone: "warning" },
  ACTIVE: { label: "Active", icon: CircleCheck, tone: "success" },
  NOTICE_GIVEN: { label: "Notice given", icon: Bell, tone: "warning" },
  MOVE_OUT_INSPECTION: { label: "Move-out inspection", icon: ClipboardCheck, tone: "info" },
  CLOSED: { label: "Closed", icon: DoorOpen, tone: "muted" },
  CANCELLED: { label: "Cancelled", icon: CircleX, tone: "muted" },
};

export function AllocationStatusPill({ status }: { status: string }) {
  const meta = ALLOCATION_STATUS[status] ?? {
    label: status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " "),
    icon: Clock,
    tone: "muted" as const,
  };
  return <DetailPill icon={meta.icon} label={meta.label} className={toneClasses[meta.tone]} />;
}

/** Every stay (allocation) the student has had, newest first. */
export function StudentStaysPanel({
  allocationsQ,
  permissions,
}: {
  allocationsQ: ReturnType<typeof useStudentAllocations>;
  permissions: StudentDetailPermissions;
}) {
  const rows = allocationsQ.data ?? [];
  // Fee plan names / rent / deposit are finance data: shown only to staff who can read fee plans.
  const showMoney = permissions.canViewFeePlans;
  const feePlanIds = [
    ...new Set(rows.map((a) => a.fee_plan_id).filter((v): v is string => v !== null)),
  ];
  const feePlansQ = useAllocationFeePlans(feePlanIds, showMoney);
  const feePlanById = new Map((feePlansQ.data ?? []).map((p) => [p.id, p]));

  if (allocationsQ.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading stay history">
        {Array.from({ length: 2 }).map((_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (allocationsQ.isError) {
    return (
      <DetailSectionError
        message="We couldn't load the stay history."
        onRetry={() => void allocationsQ.refetch()}
      />
    );
  }
  if (rows.length === 0) {
    return (
      <DetailEmpty
        icon={BedDouble}
        title="No stays yet"
        description="Once a bed is assigned from Room allocation, each stay shows up here."
      />
    );
  }

  return (
    <ul className="space-y-3">
      {rows.map((a) => {
        const feePlan = a.fee_plan_id ? (feePlanById.get(a.fee_plan_id) ?? null) : null;
        const end = a.actual_end_date ?? a.closed_at ?? a.expected_end_date;
        return (
          <li key={a.id} className="space-y-2.5 rounded-xl border border-border/80 bg-muted/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-info/10 text-info">
                  <BedDouble className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {stayLocation(a.bed) ?? "Bed details unavailable"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatIstDate(a.start_date)} →{" "}
                    {end ? formatIstDate(end) : a.status === "CLOSED" ? "Closed" : "Open"}
                  </p>
                </div>
              </div>
              <AllocationStatusPill status={a.status} />
            </div>
            {a.notice_given_at || a.requested_move_out_date ? (
              <p className="flex items-center gap-1.5 text-xs text-warning">
                <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Notice
                {a.notice_given_at ? ` given ${formatIstDate(a.notice_given_at)}` : ""}
                {a.requested_move_out_date
                  ? ` · moving out ${formatIstDate(a.requested_move_out_date)}`
                  : ""}
              </p>
            ) : null}
            {showMoney ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/70 pt-2.5 text-xs text-muted-foreground">
                <span>
                  Fee plan:{" "}
                  <span className="font-medium text-foreground">
                    {feePlan
                      ? `${feePlan.name} (${feePlan.code})`
                      : a.fee_plan_id
                        ? feePlansQ.isLoading
                          ? "Loading…"
                          : "Unavailable"
                        : "No fee plan assigned"}
                  </span>
                </span>
                <span>
                  Rent:{" "}
                  <span className="font-medium text-foreground tabular-nums">
                    {formatRupees(a.rent_snapshot_paise)}
                  </span>
                </span>
                <span>
                  Deposit:{" "}
                  <span className="font-medium text-foreground tabular-nums">
                    {formatRupees(a.deposit_snapshot_paise)}
                  </span>
                </span>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
