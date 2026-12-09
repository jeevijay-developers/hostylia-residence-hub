import type { Ref } from "react";
import { Ban, Check, type LucideIcon } from "lucide-react";

import { softCardClasses } from "@/components/student/ui";
import { useResolvedByLabel, type ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { formatLongDateTime } from "../complaint-format";
import { complaintStatusDescription } from "../complaint-status";
import { useComplaintReopenedAt } from "./queries";

type StepState = "done" | "current" | "pending";

interface TimelineStep {
  key: string;
  title: string;
  /** Short lines under the title (who / what). */
  notes: string[];
  /** Formatted time line, when the step has a real timestamp (or "Updated …"). */
  time: string | null;
  /** Resolution summary, quoted under the Resolved step. */
  summary?: string | null;
  state: StepState;
  /** Current step marker icon (cancelled uses Ban; others a filled dot). */
  icon?: LucideIcon;
}

type TimelineComplaint = Pick<
  ComplaintWithRelations,
  | "status"
  | "created_at"
  | "updated_at"
  | "assigned_at"
  | "resolved_at"
  | "closed_at"
  | "resolution_summary"
  | "reopen_until"
>;

const REOPENED_NOTE = "Reopened for another look";

interface EventStep extends TimelineStep {
  at: number;
}

function ts(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Builds the status timeline only from stored timestamps (created_at,
 * assigned_at, resolved_at, reopened_at, closed_at), ordered by time. Statuses
 * with no timestamp of their own (In progress, Waiting for your reply,
 * Cancelled) are shown as the current step with "Updated <updated_at>", never
 * an invented time. Steps that have not happened yet are listed as "Pending".
 */
function buildComplaintTimeline(
  c: TimelineComplaint,
  reopenedAt: string | null,
  resolvedByLabel: string | null,
): TimelineStep[] {
  const events: EventStep[] = [];
  const push = (step: Omit<EventStep, "at" | "time" | "state">, iso: string | null) => {
    const at = ts(iso);
    if (at == null || !iso) return;
    events.push({ ...step, at, time: formatLongDateTime(iso), state: "done" });
  };

  push({ key: "raised", title: "Complaint raised", notes: [] }, c.created_at);
  push(
    { key: "assigned", title: "Assigned", notes: ["Assigned to the hostel staff"] },
    c.assigned_at,
  );
  push(
    {
      key: "resolved",
      title: "Resolved",
      notes: [resolvedByLabel ? `Resolved by ${resolvedByLabel}` : "Resolved by the hostel team"],
      summary: c.resolution_summary?.trim() || null,
    },
    c.resolved_at,
  );
  // The row doesn't record who reopened it (student within the window, or an
  // admin override), so the note stays neutral.
  push({ key: "reopened", title: "Reopened", notes: [REOPENED_NOTE] }, reopenedAt);
  push({ key: "closed", title: "Closed", notes: [] }, c.closed_at);
  events.sort((a, b) => a.at - b.at);

  const steps: TimelineStep[] = events;
  const updated = c.updated_at ? `Updated ${formatLongDateTime(c.updated_at)}` : null;
  const markCurrent = (key: string, fallback: TimelineStep) => {
    // The status's own event becomes the current step when it is the latest
    // thing that happened. Otherwise (timestamp never recorded on a legacy row,
    // or an older event from before a reopen) add the step at the end, timed
    // with updated_at at most.
    const lastIdx = steps.length - 1;
    const last = steps[lastIdx];
    if (last && last.key === key) steps[lastIdx] = { ...last, state: "current" };
    else steps.push({ ...fallback, key: `${fallback.key}-current` });
  };
  const pending = (key: string, title: string): TimelineStep => ({
    key,
    title,
    notes: [],
    time: null,
    state: "pending",
  });

  switch (c.status) {
    case "OPEN":
      markCurrent("raised", {
        key: "raised",
        title: "Complaint raised",
        notes: [],
        time: null,
        state: "current",
      });
      steps.push(pending("assigned-next", "Assigned to staff"));
      steps.push(pending("resolution", "Resolution"));
      break;
    case "ASSIGNED":
      markCurrent("assigned", {
        key: "assigned",
        title: "Assigned",
        notes: ["Assigned to the hostel staff"],
        time: updated,
        state: "current",
      });
      steps.push(pending("progress-next", "Work in progress"));
      steps.push(pending("resolution", "Resolution"));
      break;
    case "IN_PROGRESS":
      steps.push({
        key: "progress",
        title: "In progress",
        notes: ["The hostel team is working on it"],
        time: updated,
        state: "current",
      });
      steps.push(pending("resolution", "Resolution"));
      break;
    case "WAITING_FOR_STUDENT":
      steps.push({
        key: "waiting",
        title: "Waiting for your reply",
        notes: ["Reply in the conversation below"],
        time: updated,
        state: "current",
      });
      steps.push(pending("resolution", "Resolution"));
      break;
    case "REOPENED":
      markCurrent("reopened", {
        key: "reopened",
        title: "Reopened",
        notes: [REOPENED_NOTE],
        time: updated,
        state: "current",
      });
      steps.push(pending("resolution", "Resolution"));
      break;
    case "RESOLVED":
      markCurrent("resolved", {
        key: "resolved",
        title: "Resolved",
        notes: [resolvedByLabel ? `Resolved by ${resolvedByLabel}` : "Resolved by the hostel team"],
        summary: c.resolution_summary?.trim() || null,
        time: updated,
        state: "current",
      });
      steps.push(pending("closed-next", "Closed"));
      break;
    case "CLOSED":
      markCurrent("closed", {
        key: "closed",
        title: "Closed",
        notes: [],
        time: updated,
        state: "current",
      });
      break;
    case "CANCELLED":
      steps.push({
        key: "cancelled",
        title: "Cancelled",
        notes: ["This complaint was cancelled"],
        time: updated,
        state: "current",
        icon: Ban,
      });
      break;
    default: {
      const last = steps[steps.length - 1];
      if (last) steps[steps.length - 1] = { ...last, state: "current" };
    }
  }

  return steps;
}

export function ComplaintStatusTimeline({
  complaint,
  headingRef,
}: {
  complaint: TimelineComplaint & Pick<ComplaintWithRelations, "id" | "resolved_by">;
  /** Focus target after a reopen (the heading is programmatically focusable). */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const reopenedQ = useComplaintReopenedAt(complaint.id);
  const resolvedByQ = useResolvedByLabel(complaint.id, complaint.resolved_by);
  const steps = buildComplaintTimeline(complaint, reopenedQ.data ?? null, resolvedByQ.data ?? null);

  return (
    <section
      aria-labelledby="complaint-timeline-heading"
      className={cn(softCardClasses, "p-5 sm:p-6")}
    >
      <h2
        id="complaint-timeline-heading"
        ref={headingRef}
        tabIndex={-1}
        className="font-display text-lg font-bold tracking-tight text-foreground outline-none"
      >
        Status Timeline
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{complaintStatusDescription(complaint)}</p>

      <ol className="mt-4">
        {steps.map((step, i) => {
          const isLast = i === steps.length - 1;
          const next = steps[i + 1];
          const isLineSolid =
            step.state !== "pending" && next !== undefined && next.state !== "pending";
          const isCurrent = step.state === "current";
          const CurrentIcon = step.icon;
          return (
            <li key={step.key} className="relative" aria-current={isCurrent ? "step" : undefined}>
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute left-7 top-10 -bottom-4 w-0.5 -translate-x-1/2 rounded-full",
                    isLineSolid ? "bg-primary/60" : "bg-border",
                  )}
                />
              ) : null}
              <div
                className={cn(
                  "relative flex gap-4 rounded-2xl px-3 py-3",
                  isCurrent && "bg-primary/10",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "relative mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full",
                    step.state === "done" && "bg-success text-success-foreground",
                    isCurrent &&
                      (CurrentIcon
                        ? "bg-muted text-muted-foreground"
                        : "border-2 border-primary bg-card"),
                    step.state === "pending" && "border-2 border-border bg-card",
                  )}
                >
                  {step.state === "done" ? <Check className="h-4 w-4" strokeWidth={3} /> : null}
                  {isCurrent ? (
                    CurrentIcon ? (
                      <CurrentIcon className="h-4 w-4" />
                    ) : (
                      <span className="h-3.5 w-3.5 rounded-full bg-primary" />
                    )
                  ) : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-semibold sm:text-base",
                      step.state === "pending"
                        ? "text-foreground/80"
                        : isCurrent
                          ? CurrentIcon
                            ? "text-foreground"
                            : "text-primary"
                          : "text-foreground",
                    )}
                  >
                    {step.title}
                    <span className="sr-only">
                      {step.state === "done"
                        ? " (completed)"
                        : isCurrent
                          ? " (current status)"
                          : " (not yet)"}
                    </span>
                  </p>
                  {step.state === "pending" ? (
                    <p className="mt-0.5 text-sm text-muted-foreground">Pending</p>
                  ) : null}
                  {step.notes.map((note) => (
                    <p key={note} className="mt-0.5 text-sm text-muted-foreground">
                      {note}
                    </p>
                  ))}
                  {step.time ? (
                    <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">{step.time}</p>
                  ) : null}
                  {step.summary ? (
                    <blockquote className="mt-2 break-words rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground">
                      <span className="sr-only">Resolution summary: </span>
                      {step.summary}
                    </blockquote>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
