import { forwardRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  CircleCheck,
  Clock,
  Eye,
  Loader2,
  MessageSquareWarning,
  RotateCw,
  Send,
  UtensilsCrossed,
} from "lucide-react";

import { SectionTitle, TonePill, softCardClasses } from "@/components/student/ui";
import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatServeTime } from "@/lib/ops";
import { cn, getErrorMessage } from "@/lib/utils";
import {
  RATING_OPTIONS,
  earliestServeMinutes,
  mealPresentation,
  ratingPresentation,
  type MessMenuLike,
  type ScheduledMeal,
} from "./meals";

const COMMENT_MAX = 500;

export interface MessStudent {
  id: string;
  tenant_id: string;
  property_id: string;
}

export interface MealFeedbackCardProps {
  student: MessStudent;
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>;
  /** Minutes after midnight now, in the property's timezone (same clock as `schedule`). */
  nowMinutes: number;
  /** mess_menu_id -> the student's rating. */
  ratings: ReadonlyMap<string, number>;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  canWrite: boolean;
  canViewComplaints: boolean;
  kycComplete: boolean;
  isKycLoading: boolean;
}

/**
 * Whether a meal with no serve time (at `index` in the meal-ordered schedule)
 * can already have been served. Its own time is unknown, so:
 * - a later meal in the day is already served -> it is certainly past;
 * - an earlier meal in the day is still to come -> it is certainly ahead;
 * - otherwise it opens at its meal type's earliest plausible start (so all-untimed
 *   properties still collect feedback, but never dinner at 8 AM). OTHER meals have
 *   no such start and open once nothing before them is pending.
 */
function isUntimedRateable(
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>,
  index: number,
  nowMinutes: number,
): boolean {
  const isPending = (s: ScheduledMeal<MessMenuLike>) =>
    s.status === "upcoming" || s.status === "later";
  if (schedule.slice(index + 1).some((s) => s.status === "served")) return true;
  if (schedule.slice(0, index).some(isPending)) return false;
  const opensAt = earliestServeMinutes(schedule[index]?.menu.meal ?? "");
  return opensAt === null || nowMinutes >= opensAt;
}

/**
 * The meal this card rates: the most recent meal already served today (serve
 * time passed) that the student hasn't rated; failing that, the first unrated
 * meal without a serve time that `isUntimedRateable` allows (in meal order).
 * Upcoming and later meals are never rateable.
 */
function pickTarget(
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>,
  ratings: ReadonlyMap<string, number>,
  nowMinutes: number,
): ScheduledMeal<MessMenuLike> | null {
  const isUnrated = (s: ScheduledMeal<MessMenuLike>) => !ratings.has(s.menu.id);
  const served = schedule
    .filter((s) => s.status === "served" && isUnrated(s))
    .sort((a, b) => (b.minutes ?? 0) - (a.minutes ?? 0));
  if (served[0]) return served[0];
  return (
    schedule.find(
      (s, i) =>
        s.status === "unscheduled" && isUnrated(s) && isUntimedRateable(schedule, i, nowMinutes),
    ) ?? null
  );
}

/** "How was today's food?" — one face rating (+ optional comment) per served meal. */
export const MealFeedbackCard = forwardRef<HTMLElement, MealFeedbackCardProps>(
  function MealFeedbackCard(
    {
      student,
      schedule,
      nowMinutes,
      ratings,
      isLoading,
      isError,
      onRetry,
      canWrite,
      canViewComplaints,
      kycComplete,
      isKycLoading,
    },
    ref,
  ) {
    const target = pickTarget(schedule, ratings, nowMinutes);

    let body: ReactNode;
    if (!canWrite) {
      body = (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Eye className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          View only: you can see the mess menu, but you can&apos;t submit food feedback.
        </p>
      );
    } else if (isLoading) {
      body = (
        <div className="space-y-3" aria-busy="true" aria-label="Loading feedback">
          <Skeleton className="h-4 w-40" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12 rounded-xl" />
            ))}
          </div>
        </div>
      );
    } else if (isError) {
      body = (
        <div role="alert" className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
          <p className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
            Couldn&apos;t load your meal feedback.
          </p>
          <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={onRetry}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      );
    } else if (schedule.length === 0) {
      body = (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <UtensilsCrossed className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          No menu is published for today, so there&apos;s nothing to rate yet.
        </p>
      );
    } else if (target) {
      body = (
        <FeedbackForm
          // Remount (clearing the choice and comment) whenever the target meal changes.
          key={target.menu.id}
          student={student}
          target={target}
          kycComplete={kycComplete}
          isKycLoading={isKycLoading}
        />
      );
    } else {
      body = <NoTargetState schedule={schedule} ratings={ratings} />;
    }

    return (
      <section
        ref={ref}
        tabIndex={-1}
        aria-labelledby="mess-feedback-heading"
        className={cn(
          softCardClasses,
          "scroll-mt-20 space-y-4 p-4 outline-none sm:p-5 lg:scroll-mt-4",
        )}
      >
        <div>
          <SectionTitle id="mess-feedback-heading" title="How was today's food?" />
          <p className="mt-1 text-sm text-muted-foreground">
            Share your feedback and help us improve the mess experience.
          </p>
        </div>

        {body}

        {canViewComplaints ? (
          <Button
            asChild
            variant="outline"
            size="lg"
            className="w-full rounded-2xl border-primary/40 text-primary hover:text-primary"
          >
            <Link to="/student/complaints">
              <MessageSquareWarning className="h-5 w-5" aria-hidden="true" />
              Raise Complaint
            </Link>
          </Button>
        ) : null}
      </section>
    );
  },
);

function FeedbackForm({
  student,
  target,
  kycComplete,
  isKycLoading,
}: {
  student: MessStudent;
  target: ScheduledMeal<MessMenuLike>;
  kycComplete: boolean;
  isKycLoading: boolean;
}) {
  const qc = useQueryClient();
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const meal = mealPresentation(target.menu.meal).label;

  const submit = useMutation({
    mutationFn: async (value: number) => {
      const trimmed = comment.trim();
      const { error } = await supabase.from("mess_feedback").insert({
        tenant_id: student.tenant_id,
        property_id: student.property_id,
        mess_menu_id: target.menu.id,
        student_id: student.id,
        rating: value,
        comment: trimmed ? trimmed : null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`Thanks! Your ${meal.toLowerCase()} feedback was sent.`);
    },
    onError: (e) => {
      // Unique (mess_menu_id, student_id): already rated, e.g. from another tab.
      toast.error(
        getErrorMessage(
          e,
          "Couldn't send your feedback. Please try again.",
          "You already rated this meal.",
        ),
      );
    },
    // Returned so the mutation stays pending until the ratings have refetched and
    // the card has moved on; otherwise Submit re-enables for the same meal.
    onSettled: () => qc.invalidateQueries({ queryKey: ["my-mess-feedback", student.id] }),
  });

  const canSubmit = rating !== null && kycComplete && !isKycLoading && !submit.isPending;

  return (
    <div className="space-y-4">
      <p className="text-sm font-medium text-foreground">
        Rating for {meal}
        <span className="font-normal text-muted-foreground">
          {target.menu.serve_time
            ? ` · served at ${formatServeTime(target.menu.serve_time)}`
            : " · today"}
        </span>
      </p>

      <div
        role="group"
        aria-label={`Rate today's ${meal.toLowerCase()}`}
        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      >
        {RATING_OPTIONS.map((o) => {
          const isSelected = rating === o.rating;
          return (
            <button
              key={o.rating}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setRating(o.rating)}
              disabled={submit.isPending}
              className={cn(
                "flex min-h-12 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                isSelected
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent",
              )}
            >
              <o.icon
                className={cn(
                  "h-6 w-6 shrink-0",
                  isSelected ? "text-primary" : "text-muted-foreground",
                )}
                aria-hidden="true"
              />
              {o.label}
            </button>
          );
        })}
      </div>

      {rating !== null ? (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="mess-feedback-comment">Add a comment (optional)</Label>
            <Textarea
              id="mess-feedback-comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={COMMENT_MAX}
              rows={3}
              placeholder={`What did you think of today's ${meal.toLowerCase()}?`}
            />
            <p className="text-right text-xs text-muted-foreground">
              {comment.length}/{COMMENT_MAX}
            </p>
          </div>
          {!isKycLoading && !kycComplete ? (
            <KycGateNotice message="Complete your KYC to submit mess feedback." />
          ) : null}
          <Button
            type="button"
            className="w-full rounded-2xl sm:w-auto"
            disabled={!canSubmit}
            onClick={() => {
              if (rating !== null) submit.mutate(rating);
            }}
          >
            {submit.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            Submit feedback
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function NoTargetState({
  schedule,
  ratings,
}: {
  schedule: ReadonlyArray<ScheduledMeal<MessMenuLike>>;
  ratings: ReadonlyMap<string, number>;
}) {
  const rated = schedule.filter((s) => ratings.has(s.menu.id));
  // The next meal still to rate, in meal order: the next timed one, or one with
  // no serve time that hasn't opened for feedback yet.
  const next = schedule.find(
    (s) => !ratings.has(s.menu.id) && (s.status === "upcoming" || s.status === "unscheduled"),
  );
  const nextLabel = next ? mealPresentation(next.menu.meal).label : null;
  const nextAt = next?.menu.serve_time ? formatServeTime(next.menu.serve_time) : null;

  if (rated.length === 0) {
    // Nothing served (and nothing rated) yet.
    return (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Feedback opens after the first meal is served.
          {nextLabel && nextAt ? ` ${nextLabel} is at ${nextAt}.` : ""}
        </span>
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-start gap-2 text-sm font-medium text-success">
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        Thanks for your feedback today!
      </p>
      <ul className="flex flex-wrap gap-2" aria-label="Your ratings today">
        {rated.map((s) => {
          const value = ratings.get(s.menu.id) ?? 0;
          const face = ratingPresentation(value);
          return (
            <li key={s.menu.id}>
              <TonePill tone="primary" icon={face.icon} size="md">
                {mealPresentation(s.menu.meal).label}: {face.label} ({value}/5)
              </TonePill>
            </li>
          );
        })}
      </ul>
      {nextLabel ? (
        <p className="text-sm text-muted-foreground">
          You can rate {nextLabel.toLowerCase()} after it&apos;s served
          {nextAt ? ` at ${nextAt}` : ""}.
        </p>
      ) : null}
    </div>
  );
}
