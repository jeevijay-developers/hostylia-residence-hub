import {
  Ban,
  Check,
  CircleX,
  Clock,
  LogIn,
  LogOut,
  Send,
  ShieldCheck,
  TimerOff,
  UserCheck,
  type LucideIcon,
} from "lucide-react";

import {
  softCardClasses,
  toneSolidClasses,
  toneTextClasses,
  type StudentTone,
} from "@/components/student/ui";
import { cn } from "@/lib/utils";
import { formatLongDateTime, type GatePassRow } from "./gate-pass-status";
import type { GatePassApproval } from "./queries";

type StepState = "done" | "current" | "upcoming";

interface TimelineStep {
  key: string;
  title: string;
  /** Formatted timestamp or a short note ("Waiting for the warden"). */
  detail: string;
  state: StepState;
  icon: LucideIcon;
  /** Tone for done/current steps. */
  tone: StudentTone;
}

/**
 * Builds the request timeline only from stored timestamps: created_at,
 * parent_approved_at (legacy passes that required it), warden_approved_at,
 * the REJECTED gate_pass_approvals row (or updated_at, labelled as such),
 * actual_out_at, actual_in_at and updated_at for CANCELLED / EXPIRED.
 */
function buildGatePassTimeline(
  pass: GatePassRow,
  approvals: GatePassApproval[] | undefined,
): TimelineStep[] {
  const steps: TimelineStep[] = [
    {
      key: "submitted",
      title: "Request submitted",
      detail: formatLongDateTime(pass.created_at),
      state: "done",
      icon: Send,
      tone: "primary",
    },
  ];
  const status = pass.status;

  if (pass.requires_parent_approval) {
    if (pass.parent_approved_at) {
      steps.push({
        key: "parent",
        title: "Parent approved",
        detail: formatLongDateTime(pass.parent_approved_at),
        state: "done",
        icon: UserCheck,
        tone: "primary",
      });
    } else if (status === "PENDING_PARENT") {
      steps.push({
        key: "parent",
        title: "Parent approval",
        detail: "Waiting for approval",
        state: "current",
        icon: Clock,
        tone: "warning",
      });
    }
  }

  if (pass.warden_approved_at) {
    steps.push({
      key: "warden",
      title: "Approved by warden",
      detail: formatLongDateTime(pass.warden_approved_at),
      state: "done",
      icon: ShieldCheck,
      tone: "success",
    });
  } else if (status === "REJECTED") {
    const rejection = approvals?.find((a) => a.decision === "REJECTED");
    steps.push({
      key: "warden",
      title: "Rejected",
      detail: rejection
        ? formatLongDateTime(rejection.created_at)
        : `Last updated ${formatLongDateTime(pass.updated_at)}`,
      state: "done",
      icon: CircleX,
      tone: "danger",
    });
  } else if (status === "PENDING_WARDEN" || status === "DRAFT") {
    steps.push({
      key: "warden",
      title: "Warden approval",
      detail: "Waiting for the warden",
      state: "current",
      icon: Clock,
      tone: "warning",
    });
  } else if (status === "PENDING_PARENT") {
    steps.push({
      key: "warden",
      title: "Warden approval",
      detail: "After the step above",
      state: "upcoming",
      icon: ShieldCheck,
      tone: "muted",
    });
  }

  const pendingFlow =
    status === "PENDING_WARDEN" || status === "PENDING_PARENT" || status === "DRAFT";

  if (pass.actual_out_at) {
    steps.push({
      key: "out",
      title: "Left hostel",
      detail: formatLongDateTime(pass.actual_out_at),
      state: "done",
      icon: LogOut,
      tone: "success",
    });
  } else if (status === "APPROVED") {
    steps.push({
      key: "out",
      title: "Leave the hostel",
      detail: "Scan your QR at the gate",
      state: "current",
      icon: LogOut,
      // Not happened yet, so not green: green is kept for done / approved steps.
      tone: "primary",
    });
  } else if (pendingFlow) {
    steps.push({
      key: "out",
      title: "Leave the hostel",
      detail: "After approval",
      state: "upcoming",
      icon: LogOut,
      tone: "muted",
    });
  }

  if (pass.actual_in_at) {
    steps.push({
      key: "in",
      title: "Returned",
      detail: formatLongDateTime(pass.actual_in_at),
      state: "done",
      icon: LogIn,
      tone: "info",
    });
  } else if (status === "ACTIVE") {
    steps.push({
      key: "in",
      title: "Return to hostel",
      detail: `Expected by ${formatLongDateTime(pass.expected_in_at)}`,
      state: "current",
      icon: LogIn,
      tone: "info",
    });
  } else if (pendingFlow || status === "APPROVED") {
    steps.push({
      key: "in",
      title: "Return to hostel",
      detail: `Expected by ${formatLongDateTime(pass.expected_in_at)}`,
      state: "upcoming",
      icon: LogIn,
      tone: "muted",
    });
  }

  if (status === "CANCELLED") {
    steps.push({
      key: "closed",
      title: "Cancelled",
      detail: formatLongDateTime(pass.updated_at),
      state: "done",
      icon: Ban,
      tone: "muted",
    });
  } else if (status === "EXPIRED") {
    steps.push({
      key: "closed",
      title: "Expired",
      detail: formatLongDateTime(pass.updated_at),
      state: "done",
      icon: TimerOff,
      tone: "muted",
    });
  }

  return steps;
}

export function GatePassTimeline({
  pass,
  approvals,
}: {
  pass: GatePassRow;
  approvals: GatePassApproval[] | undefined;
}) {
  const steps = buildGatePassTimeline(pass, approvals);
  // As in the mockup, the latest completed step is the highlighted one (solid
  // fill in its tone, e.g. a green check for "Approved by warden"). A step in
  // progress after it keeps its own outlined style and is the aria "current" step.
  const currentIndex = steps.findIndex((s) => s.state === "current");
  const lastDoneIndex = steps.reduce((acc, s, i) => (s.state === "done" ? i : acc), -1);
  const highlightIndex = lastDoneIndex;
  const ariaCurrentIndex = currentIndex >= 0 ? currentIndex : lastDoneIndex;

  return (
    <section aria-labelledby="gp-timeline-heading" className={cn(softCardClasses, "p-5 sm:p-6")}>
      <h2
        id="gp-timeline-heading"
        className="font-display text-lg font-bold tracking-tight text-foreground"
      >
        Request Timeline
      </h2>
      <ol className="mt-4">
        {steps.map((step, i) => {
          const isLast = i === steps.length - 1;
          const isHighlighted = i === highlightIndex;
          const Icon =
            step.state === "done" && isHighlighted && step.tone === "success" ? Check : step.icon;
          return (
            <li
              key={step.key}
              className="relative flex gap-4 pb-5 last:pb-0"
              aria-current={i === ariaCurrentIndex ? "step" : undefined}
            >
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute left-5 top-11 -bottom-1 w-0.5 -translate-x-1/2 rounded-full",
                    step.state === "done" ? "bg-primary/60" : "bg-border",
                  )}
                />
              ) : null}
              <span
                aria-hidden="true"
                className={cn(
                  "relative grid h-10 w-10 shrink-0 place-items-center rounded-full border-2",
                  step.state === "upcoming" &&
                    "border-dashed border-border bg-card text-muted-foreground",
                  step.state === "current" &&
                    cn("border-current bg-card", toneTextClasses[step.tone]),
                  step.state === "done" &&
                    (isHighlighted
                      ? cn("border-transparent", toneSolidClasses[step.tone])
                      : "border-primary/40 bg-primary/10 text-primary"),
                )}
              >
                <Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0 pt-1">
                <p
                  className={cn(
                    "text-sm font-semibold sm:text-base",
                    step.state === "upcoming"
                      ? "text-muted-foreground"
                      : isHighlighted
                        ? step.tone === "muted"
                          ? "text-foreground"
                          : toneTextClasses[step.tone]
                        : "text-foreground",
                  )}
                >
                  {step.title}
                  <span className="sr-only">
                    {step.state === "done"
                      ? " (completed)"
                      : step.state === "current"
                        ? " (in progress)"
                        : " (not yet)"}
                  </span>
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
