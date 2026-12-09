import { Link } from "@tanstack/react-router";
import { CalendarClock, EyeOff, Lock, Star, UserCheck, UserRound } from "lucide-react";

import { ComplaintCommentThread } from "@/components/complaints/ComplaintCommentThread";
import { ComplaintTimeline } from "@/components/complaints/ComplaintTimeline";
import {
  ComplaintCategoryChip,
  ComplaintNumberPill,
  ComplaintPriorityPill,
  ComplaintSlaPill,
  ComplaintStatusPill,
} from "@/components/hostel/complaints/ComplaintBadges";
import { ComplaintPhotoGallery } from "@/components/hostel/complaints/ComplaintPhotoGallery";
import {
  TARGET_ICON,
  TARGET_LABEL,
  assignActionLabel,
  useStatusTargets,
  type StatusTarget,
} from "@/components/hostel/complaints/complaint-display";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResolvedByLabel } from "@/lib/complaint";
import {
  canAssignComplaintWarden,
  complaintLocation,
  complaintStudentLink,
  type ComplaintsArea,
  type ComplaintsPermissions,
} from "@/lib/complaints-access";
import { formatRaised, useRoomBeds, type PropertyComplaint } from "@/lib/property-complaints";

/**
 * A complaint's details for the Complaints workspace: everything on the row plus the
 * description, resolution, the student's rating, timeline and conversation (the shared
 * ComplaintTimeline / ComplaintCommentThread components). A raised complaint is read-only (CMP1):
 * the only actions are the status moves and Assign / Reassign warden the signed-in staff member
 * may make, kept in the header (top right on wide screens) so they are always in reach.
 */
export function ComplaintDetailsSheet({
  complaint,
  userId,
  wardenName,
  area,
  permissions,
  onClose,
  onAssign,
  onStatus,
}: {
  complaint: PropertyComplaint;
  userId: string | null;
  wardenName: string | null;
  area: ComplaintsArea;
  permissions: ComplaintsPermissions;
  onClose: () => void;
  onAssign: () => void;
  onStatus: (target: StatusTarget) => void;
}) {
  const targets = useStatusTargets(complaint, permissions);
  const canAssign = canAssignComplaintWarden(permissions, complaint);
  const AssignIcon = TARGET_ICON.ASSIGNED;
  const studentLink = complaintStudentLink(area, permissions, complaint);
  const place = complaintLocation(permissions, complaint);
  const resolvedByQ = useResolvedByLabel(complaint.id, complaint.resolved_by);
  const bedsQ = useRoomBeds(complaint.bed_id && place.room ? complaint.room_id : null);
  const bed = (bedsQ.data ?? []).find((b) => b.id === complaint.bed_id);

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      {/* The header (pills, actions, title) stays fixed and only the body below it scrolls, so the
          actions are always visible however long the description, timeline or conversation is. */}
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 space-y-2 border-b border-border/80 px-6 pb-4 pt-6">
          {/* pr-8 keeps the actions clear of the dialog's close button. */}
          <div className="flex flex-col gap-2 pr-8 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <ComplaintNumberPill number={complaint.complaint_number} />
              <ComplaintStatusPill status={complaint.status} />
              <ComplaintPriorityPill priority={complaint.priority} />
              <ComplaintSlaPill complaint={complaint} />
            </div>
            {canAssign || targets.length > 0 ? (
              <div
                role="group"
                aria-label="Complaint actions"
                className="flex shrink-0 flex-wrap gap-2 sm:justify-end"
              >
                {canAssign ? (
                  <Button size="sm" variant="outline" onClick={onAssign}>
                    <AssignIcon className="h-4 w-4" aria-hidden="true" />
                    {assignActionLabel(complaint)}
                  </Button>
                ) : null}
                {targets.map((t) => {
                  const Icon = TARGET_ICON[t];
                  return (
                    <Button
                      key={t}
                      size="sm"
                      variant={t === "RESOLVED" ? "default" : "outline"}
                      onClick={() => onStatus(t)}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      {TARGET_LABEL[t]}
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </div>
          <DialogTitle className="text-lg">{complaint.title}</DialogTitle>
        </DialogHeader>

        <div className="grid min-h-0 grid-cols-1 gap-4 overflow-y-auto px-6 pb-6 pt-4">
          <DialogDescription className="whitespace-pre-wrap text-sm text-foreground/80">
            {complaint.description}
          </DialogDescription>

          <dl className="grid grid-cols-1 gap-3 rounded-xl border border-border/80 p-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">Student</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-foreground">
                {complaint.is_anonymous ? (
                  <>
                    <EyeOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    Anonymous student
                  </>
                ) : (
                  <>
                    <UserRound className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    {studentLink && complaint.student_full_name ? (
                      <Link
                        {...studentLink}
                        className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {complaint.student_full_name}
                      </Link>
                    ) : (
                      (complaint.student_full_name ?? "—")
                    )}
                    {complaint.student_admission_number ? (
                      <span className="text-muted-foreground">
                        · {complaint.student_admission_number}
                      </span>
                    ) : null}
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Room / bed</dt>
              <dd className="mt-0.5 text-foreground">
                {place.room
                  ? `Room ${place.room}`
                  : complaint.room_number
                    ? "Hidden (anonymous)"
                    : "No room"}
                {place.room && bed ? ` / Bed ${bed.code}` : ""}
                {place.block ? (
                  <span className="text-muted-foreground"> · {place.block}</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Category</dt>
              <dd className="mt-1">
                <ComplaintCategoryChip name={complaint.category_name} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Assigned warden</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-foreground">
                <UserCheck className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {complaint.assigned_to ? (wardenName ?? "Assigned staff member") : "Unassigned"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Raised</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 text-foreground">
                <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {formatRaised(complaint.created_at)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">SLA due</dt>
              <dd className="mt-0.5 text-foreground">{formatRaised(complaint.sla_due_at)}</dd>
            </div>
          </dl>

          {/* Accountants have no documents / complaint-media read, so the gallery would
            always look empty for them: only admins and wardens get it. */}
          {area !== "accountant" ? <ComplaintPhotoGallery complaintId={complaint.id} /> : null}

          {complaint.resolution_summary ? (
            <div className="rounded-xl border border-success/30 bg-success/5 p-3 text-sm">
              <p className="font-medium text-success">Resolution</p>
              <p className="mt-1 whitespace-pre-wrap text-foreground">
                {complaint.resolution_summary}
              </p>
              {complaint.resolved_at ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  By {resolvedByQ.data ?? "—"} on {formatRaised(complaint.resolved_at)}
                </p>
              ) : null}
            </div>
          ) : null}

          {complaint.rating != null ? (
            <div className="rounded-xl border border-border/80 p-3 text-sm">
              <p className="text-xs text-muted-foreground">Student rating</p>
              <div
                className="mt-1 flex items-center gap-0.5"
                aria-label={`${complaint.rating} out of 5`}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star
                    key={n}
                    className={
                      n <= (complaint.rating ?? 0)
                        ? "h-4 w-4 fill-warning text-warning"
                        : "h-4 w-4 text-muted-foreground"
                    }
                    aria-hidden="true"
                  />
                ))}
              </div>
              {complaint.rating_comment ? (
                <p className="mt-1 whitespace-pre-wrap text-foreground">
                  {complaint.rating_comment}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Complaints can't be edited once raised; only the status and the assigned warden can
            change.
          </p>

          <div className="rounded-xl border border-border/80 p-3">
            <ComplaintTimeline complaint={complaint} />
          </div>
          <ComplaintCommentThread complaint={complaint} userId={userId} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
