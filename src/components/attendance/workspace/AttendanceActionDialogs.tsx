import { useState } from "react";
import { CalendarDays, Loader2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LeaveReviewPanel } from "@/components/attendance/LeaveReviewPanel";
import { DAY_STATUS_LABEL } from "@/lib/attendance-day";
import { usePropertyPendingLeaveCount } from "@/lib/property-attendance";

const REMARK_MAX = 500;

export interface RemarkRequest {
  status: "ABSENT" | "LATE";
  students: { id: string; name: string }[];
  /** Prefill (a single student's saved remark). */
  defaultRemark: string;
}

/** Absent / Late need a remark (bulkMarkAttendance rejects them without one). */
export function AttendanceRemarkDialog({
  request,
  dayLabel,
  isSaving,
  onCancel,
  onConfirm,
}: {
  request: RemarkRequest | null;
  dayLabel: string;
  isSaving: boolean;
  onCancel: () => void;
  onConfirm: (remark: string) => void;
}) {
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && !isSaving && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request ? (
          // Keyed so the textarea starts from the request's own prefill each time.
          <RemarkForm
            key={`${request.status}-${request.students.map((s) => s.id).join(",")}`}
            request={request}
            dayLabel={dayLabel}
            isSaving={isSaving}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RemarkForm({
  request,
  dayLabel,
  isSaving,
  onCancel,
  onConfirm,
}: {
  request: RemarkRequest;
  dayLabel: string;
  isSaving: boolean;
  onCancel: () => void;
  onConfirm: (remark: string) => void;
}) {
  const [remark, setRemark] = useState(request.defaultRemark);
  const label = DAY_STATUS_LABEL[request.status];
  const who =
    request.students.length === 1
      ? (request.students[0]?.name ?? "this student")
      : `${request.students.length} students`;
  const isValid = remark.trim().length > 0;
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (isValid) onConfirm(remark.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>Mark {label.toLowerCase()}</DialogTitle>
        <DialogDescription>
          {who} will be marked {label.toLowerCase()} for {dayLabel}. A remark is required.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="attendance-remark">Remark</Label>
        <Textarea
          id="attendance-remark"
          value={remark}
          maxLength={REMARK_MAX}
          onChange={(e) => setRemark(e.target.value)}
          placeholder="e.g. Sick, Medical leave, Went home"
          rows={3}
          autoFocus
        />
      </div>
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" disabled={!isValid || isSaving}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Mark {label.toLowerCase()}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * "Mark On Leave": attendance has an ON_LEAVE status, but it is only ever written
 * by approving a leave request (bulkMarkAttendance rejects it and a DB trigger
 * guards it), so this opens the leave review instead of saving a mark.
 */
export function OnLeaveDialog({
  propertyId,
  canReview,
  open,
  onOpenChange,
}: {
  propertyId: string;
  /** review_leave_request needs attendance_edit; without it only the explanation shows. */
  canReview: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pendingQ = usePropertyPendingLeaveCount(propertyId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-info" aria-hidden="true" />
            On Leave comes from leave requests
          </DialogTitle>
          <DialogDescription>
            Attendance can’t be set to On Leave by hand. When a leave request is approved, the
            student reads On Leave for every day it covers and their attendance is locked for those
            days. {canReview ? "Review the pending requests below." : ""}
          </DialogDescription>
        </DialogHeader>
        {!canReview ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            You don’t have permission to review leave requests. Ask your Hostel Admin.
          </p>
        ) : null}
        {canReview ? <LeaveReviewPanel propertyId={propertyId} /> : null}
        {!canReview ? null : pendingQ.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading leave requests…
          </p>
        ) : pendingQ.isError ? (
          <p className="text-sm text-destructive">Couldn’t load the leave requests.</p>
        ) : (pendingQ.data ?? 0) === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            No leave requests are waiting for review.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Confirms deleting saved marks (back to Not marked). Can't be undone. */
export function ClearMarksDialog({
  target,
  dayLabel,
  isPending,
  onCancel,
  onConfirm,
}: {
  target: { ids: string[]; label: string } | null;
  dayLabel: string;
  isPending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && !isPending && onCancel()}>
      <AlertDialogContent className="rounded-2xl border-border bg-card">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-foreground">
            Delete attendance {target && target.ids.length > 1 ? "records" : "record"}?
          </AlertDialogTitle>
          <AlertDialogDescription className="text-muted-foreground">
            This clears {target?.label}’s attendance for {dayLabel} back to unmarked. This can’t be
            undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel className="rounded-xl" disabled={isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
            disabled={isPending}
            className="rounded-xl bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Confirm
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
