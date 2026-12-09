import { type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  BedDouble,
  Bell,
  CalendarDays,
  ChevronDown,
  CircleX,
  DoorOpen,
  Hash,
  IndianRupee,
  Link2,
  Loader2,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { StudentAvatar, StudentStatusPill } from "@/components/hostel/students/StudentStatusPill";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { STUDENT_BED_ACTION_LABEL, studentBedAction } from "@/lib/allocation-eligibility";
import { formatIstDate } from "@/lib/ist";
import { setStudentReviewStatus } from "@/lib/student-admin.functions";
import {
  invalidateStudentDetail,
  stayLocation,
  type StudentAllocationRow,
  type StudentDetailRow,
} from "@/lib/student-detail";
import {
  studentDetailAllocationsLink,
  studentDetailMoveOutLink,
  type StudentDetailArea,
  type StudentDetailPermissions,
} from "@/lib/student-detail-access";
import { confirmStudentAdmission } from "@/lib/student.functions";
import { formatRupees } from "@/lib/student-placement";
import { displayIndianPhone } from "@/schemas/auth";

import { DETAIL_CARD, useOpenOnStudentProperty, type KycSummary } from "./student-detail-display";
import { KycPill, PortalLinkPill } from "./StudentDetailUi";

export type StudentDetailDialogKind = "edit" | "payment" | "reject" | "notice";

type ReviewMove = "VERIFIED" | "APPLICANT";

const REVIEW_TOAST: Record<string, string> = {
  "APPLICANT>VERIFIED": "marked verified",
  "VERIFIED>APPLICANT": "moved back to applicants",
  "REJECTED>APPLICANT": "restored to applicants",
};

function ItemHint({ children }: { children: ReactNode }) {
  return <span className="block text-xs font-normal text-muted-foreground">{children}</span>;
}

/** One labelled fact in the header's strip (admission ID, phone, bed…). */
function HeaderFact({
  icon: Icon,
  label,
  value,
  title,
}: {
  icon: LucideIcon;
  label: string;
  /** null = not on record: shown as a muted em dash. */
  value: ReactNode;
  title?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 py-1 xl:px-5 xl:first:pl-0 xl:last:pr-0">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p
          className={`line-clamp-2 text-sm font-medium [overflow-wrap:anywhere] ${value === null ? "text-muted-foreground" : "text-foreground"}`}
          title={title}
        >
          {value ?? "—"}
        </p>
      </div>
    </div>
  );
}

/**
 * The profile header: who the student is, where they stay, and the lifecycle
 * actions valid for their status (the same moves as the Students directory's
 * row menu). Every action goes through its own server function / RPC, which
 * re-checks the rules; `permissions` only hides what the caller can't use.
 */
export function StudentDetailHeader({
  student,
  area,
  permissions,
  stay,
  allocationsReady,
  kyc,
  duesPaise,
  onOpenDialog,
}: {
  student: StudentDetailRow;
  area: StudentDetailArea;
  permissions: StudentDetailPermissions;
  /** The bed-holding allocation, if any. */
  stay: StudentAllocationRow | null;
  /**
   * Whether the student's allocations have loaded. Until then `stay` is null for everyone, so the
   * bed action (which depends on holding a bed) stays hidden rather than flashing the wrong one.
   */
  allocationsReady: boolean;
  kyc: KycSummary | null;
  /** Outstanding dues; null when unknown or not viewable. */
  duesPaise: number | null;
  onOpenDialog: (kind: StudentDetailDialogKind) => void;
}) {
  const qc = useQueryClient();
  const openOnProperty = useOpenOnStudentProperty(area, student.property_id);
  const refresh = () => invalidateStudentDetail(qc, student.id, student.property_id);

  const status = student.status;
  const isArchived = student.deleted_at !== null;
  const isReviewable = status === "APPLICANT" || status === "VERIFIED";
  const isLiving = status === "ACTIVE" || status === "NOTICE_GIVEN";
  const hasOpenAllocation = stay !== null;
  const canReview = permissions.canChangeStatus && !isArchived;
  const moveOutLink = studentDetailMoveOutLink(area, student.id);
  const canMoveOut = permissions.canMoveOut && !isArchived && isLiving;
  const canGiveNotice = canMoveOut && status === "ACTIVE" && stay?.status === "ACTIVE";
  const canStartMoveOut = canMoveOut && moveOutLink !== null;
  const hasStatusMenu =
    (canReview && (isReviewable || status === "REJECTED")) || canGiveNotice || canStartMoveOut;
  const allocationsLink = studentDetailAllocationsLink(area, student.id);
  // Assign (applicant / verified), Re-allocate (moved out, or live without a bed) or Change bed.
  // Hidden until the allocations load (or if they fail): "no stay yet" is not "no bed".
  const bedAction =
    isArchived || !allocationsReady ? null : studentBedAction(status, hasOpenAllocation);
  const showBedLink =
    bedAction !== null &&
    allocationsLink !== null &&
    (bedAction === "change" ? permissions.canChangeBed : permissions.canAllocate);
  const showLinkAccount = permissions.canLinkAccount && !student.profile_id && !isArchived;
  const showPayment = permissions.canRecordPayment && !isArchived && (duesPaise ?? 0) > 0;
  const showEdit = permissions.canEdit && !isArchived;

  const reviewFn = useServerFn(setStudentReviewStatus);
  const review = useMutation({
    mutationFn: (next: ReviewMove) => reviewFn({ data: { student_id: student.id, status: next } }),
    onSuccess: (_res, next) => {
      toast.success(`${student.full_name} ${REVIEW_TOAST[`${status}>${next}`] ?? "updated"}`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't change the status"),
    onSettled: () => refresh(),
  });

  const confirmFn = useServerFn(confirmStudentAdmission);
  const confirmAdmission = useMutation({
    mutationFn: () => confirmFn({ data: { student_id: student.id } }),
    onSuccess: () => {
      toast.success("Account linked — the student can now sign in to their portal");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not link the account"),
    onSettled: () => refresh(),
  });

  const location = stay ? stayLocation(stay.bed) : null;
  const joined = student.joined_at ?? stay?.activated_at ?? null;

  return (
    <Card className={`overflow-hidden ${DETAIL_CARD}`}>
      <CardContent className="p-0">
        <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <StudentAvatar
              id={student.id}
              name={student.full_name}
              className="h-16 w-16 text-xl ring-4 ring-primary/10 sm:h-[72px] sm:w-[72px] sm:text-2xl"
            />
            <div className="min-w-0 space-y-2">
              <h1 className="break-words font-display text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
                {student.full_name}
              </h1>
              <div className="flex flex-wrap items-center gap-1.5">
                <StudentStatusPill status={status} />
                {isArchived ? <StudentStatusPill status="ARCHIVED" /> : null}
                <PortalLinkPill isLinked={!!student.profile_id} />
                {kyc ? <KycPill summary={kyc} /> : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
            {showPayment ? (
              <Button
                className="h-10 rounded-xl max-sm:grow lg:h-9"
                onClick={() => onOpenDialog("payment")}
              >
                <IndianRupee className="h-4 w-4" aria-hidden="true" /> Record payment
                {duesPaise ? (
                  <span className="sr-only"> — {formatRupees(duesPaise)} due</span>
                ) : null}
              </Button>
            ) : null}
            {showEdit ? (
              <Button
                variant="outline"
                className="h-10 rounded-xl max-sm:grow lg:h-9"
                onClick={() => onOpenDialog("edit")}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" /> Edit details
              </Button>
            ) : null}
            {showBedLink && allocationsLink ? (
              <Button asChild variant="outline" className="h-10 rounded-xl max-sm:grow lg:h-9">
                <Link {...allocationsLink} onClick={openOnProperty}>
                  {bedAction === "change" ? (
                    <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <BedDouble className="h-4 w-4" aria-hidden="true" />
                  )}
                  {bedAction ? STUDENT_BED_ACTION_LABEL[bedAction] : null}
                </Link>
              </Button>
            ) : null}
            {showLinkAccount ? (
              <Button
                variant="outline"
                className="h-10 rounded-xl max-sm:grow lg:h-9"
                disabled={confirmAdmission.isPending}
                onClick={() => confirmAdmission.mutate()}
              >
                {confirmAdmission.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                )}
                Confirm &amp; link account
              </Button>
            ) : null}
            {hasStatusMenu ? (
              // Non-modal so a dialog opened from an item gets focus cleanly once the menu closes.
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    className="h-10 rounded-xl max-sm:grow lg:h-9"
                    disabled={review.isPending}
                  >
                    {review.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    )}
                    Change status
                    <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                    Lifecycle
                  </DropdownMenuLabel>
                  {canReview && status === "APPLICANT" ? (
                    <DropdownMenuItem onSelect={() => review.mutate("VERIFIED")}>
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Mark verified
                    </DropdownMenuItem>
                  ) : null}
                  {canReview && status === "VERIFIED" ? (
                    <DropdownMenuItem onSelect={() => review.mutate("APPLICANT")}>
                      <Undo2 className="h-4 w-4" aria-hidden="true" /> Back to applicant
                    </DropdownMenuItem>
                  ) : null}
                  {canReview && status === "REJECTED" ? (
                    <DropdownMenuItem onSelect={() => review.mutate("APPLICANT")}>
                      <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restore to applicant
                    </DropdownMenuItem>
                  ) : null}
                  {canGiveNotice ? (
                    <DropdownMenuItem onSelect={() => onOpenDialog("notice")}>
                      <Bell className="h-4 w-4" aria-hidden="true" /> Record move-out notice
                    </DropdownMenuItem>
                  ) : null}
                  {canStartMoveOut && moveOutLink ? (
                    <DropdownMenuItem asChild>
                      <Link {...moveOutLink}>
                        <DoorOpen className="h-4 w-4" aria-hidden="true" /> Start move-out
                      </Link>
                    </DropdownMenuItem>
                  ) : null}
                  {canReview && isReviewable ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={hasOpenAllocation}
                        onSelect={() => onOpenDialog("reject")}
                        className="items-start text-destructive focus:text-destructive"
                      >
                        <CircleX className="mt-0.5 h-4 w-4" aria-hidden="true" />
                        <span>
                          Reject…
                          {hasOpenAllocation ? (
                            <ItemHint>They hold a bed allocation</ItemHint>
                          ) : null}
                        </span>
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-border/70 bg-muted/30 px-5 py-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-3 xl:grid-cols-[minmax(0,0.85fr)_minmax(0,0.85fr)_minmax(0,1.25fr)_minmax(0,1.4fr)_minmax(0,0.85fr)] xl:gap-0 xl:divide-x xl:divide-border/70">
          <HeaderFact icon={Hash} label="Admission ID" value={student.admission_number} />
          <HeaderFact
            icon={Phone}
            label="Phone"
            value={student.phone ? displayIndianPhone(student.phone) : null}
          />
          <HeaderFact
            icon={Mail}
            label="Email"
            value={student.email || null}
            title={student.email ?? undefined}
          />
          <HeaderFact
            icon={BedDouble}
            label="Current bed"
            value={location}
            title={location ?? undefined}
          />
          <HeaderFact
            icon={CalendarDays}
            label="Joined"
            value={joined ? formatIstDate(joined) : null}
          />
        </div>
      </CardContent>
    </Card>
  );
}
