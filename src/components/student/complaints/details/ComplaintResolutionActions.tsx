import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Loader2, RotateCcw, Star, ThumbsUp } from "lucide-react";
import { toast } from "sonner";

import { softCardClasses } from "@/components/student/ui";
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
import { Textarea } from "@/components/ui/textarea";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { complaintCommentSchema, ratingSchema } from "@/schemas/complaint";
import { canRate, isReopenable, reopenTimeLeft } from "../complaint-status";
import { useRateComplaint, useReopenComplaint } from "../queries";

type ActionComplaint = Pick<
  ComplaintWithRelations,
  "id" | "tenant_id" | "property_id" | "status" | "reopen_until" | "rating" | "rating_comment"
>;

const STAR_VALUES = [1, 2, 3, 4, 5] as const;
const RATING_WORDS: Record<number, string> = {
  1: "Poor",
  2: "Fair",
  3: "Good",
  4: "Very good",
  5: "Excellent",
};

// ─── Rating ────────────────────────────────────────────────────────────────

/**
 * Rate the resolution (RESOLVED / CLOSED, not yet rated, write access), or
 * show the saved rating read-only. Same DB write as RatingWidget, via
 * useRateComplaint (ratingSchema + 0-row check).
 */
export function ComplaintRatingCard({
  complaint,
  canWrite,
}: {
  complaint: ActionComplaint;
  canWrite: boolean;
}) {
  // After a successful rate the form (with focus on Submit) is replaced by the
  // read-only card; move focus to its heading so it doesn't fall to <body>.
  const [isJustRated, setIsJustRated] = useState(false);
  const savedHeadingRef = useRef<HTMLHeadingElement>(null);
  const hasRating = complaint.rating != null;
  useEffect(() => {
    if (!isJustRated || !hasRating) return;
    savedHeadingRef.current?.focus();
    setIsJustRated(false);
  }, [isJustRated, hasRating]);

  if (complaint.rating != null) {
    const saved = complaint.rating;
    return (
      <section
        aria-labelledby="complaint-rating-saved-heading"
        className={cn(softCardClasses, "p-5 sm:p-6")}
      >
        <h2
          id="complaint-rating-saved-heading"
          ref={savedHeadingRef}
          tabIndex={-1}
          className="font-display text-lg font-bold tracking-tight text-foreground outline-none"
        >
          Your Rating
        </h2>
        <div className="mt-2 flex items-center gap-1">
          {STAR_VALUES.map((n) => (
            <Star
              key={n}
              aria-hidden="true"
              className={cn(
                "h-6 w-6",
                n <= saved ? "fill-warning text-warning" : "text-muted-foreground/50",
              )}
            />
          ))}
          <span className="ml-2 text-sm font-medium text-foreground">
            {saved}/5{RATING_WORDS[saved] ? ` · ${RATING_WORDS[saved]}` : ""}
          </span>
        </div>
        {complaint.rating_comment?.trim() ? (
          <p className="mt-2 whitespace-pre-line break-words text-sm text-muted-foreground">
            {complaint.rating_comment}
          </p>
        ) : null}
      </section>
    );
  }

  if (!canWrite || !canRate(complaint)) return null;
  return <RatingForm complaint={complaint} onRated={() => setIsJustRated(true)} />;
}

function RatingForm({ complaint, onRated }: { complaint: ActionComplaint; onRated: () => void }) {
  const rate = useRateComplaint(complaint);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Saved, waiting for the refetch that swaps in the read-only card: keep the
  // form locked so the rating can't be submitted twice.
  const [isSaved, setIsSaved] = useState(false);
  const starRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isLocked = rate.isPending || isSaved;

  const pick = (n: number) => {
    setRating(n);
    setError(null);
  };

  // Radio-group keyboard model: one Tab stop (the checked star, else the
  // first), arrows/Home/End move and select.
  const onStarKeyDown = (e: KeyboardEvent<HTMLButtonElement>, n: number) => {
    let next: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = n === 5 ? 1 : n + 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = n === 1 ? 5 : n - 1;
    else if (e.key === "Home") next = 1;
    else if (e.key === "End") next = 5;
    if (next == null) return;
    e.preventDefault();
    pick(next);
    starRefs.current[next - 1]?.focus();
  };

  const submit = () => {
    const parsed = ratingSchema.safeParse({ rating, rating_comment: comment });
    if (!parsed.success) {
      setError(rating < 1 ? "Pick 1 to 5 stars" : (parsed.error.issues[0]?.message ?? null));
      return;
    }
    setError(null);
    rate.mutate(
      { rating: parsed.data.rating, comment: parsed.data.rating_comment || undefined },
      {
        onSuccess: () => {
          setIsSaved(true);
          toast.success("Thanks for your feedback");
          onRated();
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };

  return (
    <section
      aria-labelledby="complaint-rate-heading"
      className={cn(softCardClasses, "space-y-3 p-5 sm:p-6")}
    >
      <div className="flex items-start gap-3">
        <ThumbsUp className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div>
          <h2
            id="complaint-rate-heading"
            className="font-display text-lg font-bold tracking-tight text-foreground"
          >
            Rate this resolution
          </h2>
          <p className="text-sm text-muted-foreground">
            Your feedback helps the hostel team improve.
          </p>
        </div>
      </div>

      <div
        role="radiogroup"
        aria-labelledby="complaint-rate-heading"
        className="flex flex-wrap items-center gap-1"
      >
        {STAR_VALUES.map((n) => (
          <button
            key={n}
            ref={(el) => {
              starRefs.current[n - 1] = el;
            }}
            type="button"
            role="radio"
            aria-checked={rating === n}
            aria-label={`${n} star${n === 1 ? "" : "s"} (${RATING_WORDS[n]})`}
            tabIndex={rating === n || (rating === 0 && n === 1) ? 0 : -1}
            onClick={() => pick(n)}
            onKeyDown={(e) => onStarKeyDown(e, n)}
            disabled={isLocked}
            className="grid h-10 w-10 place-items-center rounded-lg transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <Star
              aria-hidden="true"
              className={cn(
                "h-7 w-7",
                n <= rating ? "fill-warning text-warning" : "text-muted-foreground/60",
              )}
            />
          </button>
        ))}
        {rating > 0 ? (
          <span className="ml-1 text-sm font-medium text-foreground">{RATING_WORDS[rating]}</span>
        ) : null}
      </div>

      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        rows={2}
        maxLength={1000}
        placeholder="Anything to add? (optional)"
        aria-label="Rating comment (optional)"
        disabled={isLocked}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={isLocked || rating < 1}>
          {rate.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Submit rating
        </Button>
      </div>
    </section>
  );
}

// ─── Reopen ────────────────────────────────────────────────────────────────

/** Bottom primary action: only for RESOLVED inside the reopen window, with write access. */
export function ReopenComplaintButton({
  complaint,
  onReopen,
  buttonRef,
}: {
  complaint: ActionComplaint;
  onReopen: () => void;
  /** Lets the dialog hand focus back here when it closes without reopening. */
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const left = reopenTimeLeft(complaint);
  if (!isReopenable(complaint)) return null;
  return (
    <div className="space-y-2">
      <Button
        ref={buttonRef}
        type="button"
        size="lg"
        className="h-12 w-full rounded-2xl text-base [&_svg]:size-5"
        onClick={onReopen}
      >
        <RotateCcw aria-hidden="true" />
        Reopen complaint
      </Button>
      {left ? (
        <p className="text-center text-sm text-muted-foreground">
          Not fixed? You can reopen it for {left}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Asks why the issue is not fixed, reopens (status REOPENED; the DB allows it
 * only for the student's own RESOLVED complaint inside reopen_until) and then
 * posts the reason as a comment.
 *
 * Fully controlled (no AlertDialogTrigger), so Radix has nothing to return
 * focus to: `getReturnFocus` picks the element to focus when it closes (the
 * opener, or a stable heading after a successful reopen).
 */
export function ReopenComplaintDialog({
  complaint,
  open,
  onOpenChange,
  onReopened,
  getReturnFocus,
}: {
  complaint: ActionComplaint;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the reopen has been saved (before the dialog closes). */
  onReopened?: () => void;
  getReturnFocus?: () => HTMLElement | null;
}) {
  const reopen = useReopenComplaint(complaint);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const parsed = complaintCommentSchema.safeParse({ body: reason });
    if (!parsed.success) {
      setError("Tell the hostel team what is still wrong.");
      return;
    }
    setError(null);
    reopen.mutate(
      { reason: parsed.data.body },
      {
        onSuccess: ({ isReasonSaved }) => {
          if (isReasonSaved) toast.success("Complaint reopened");
          else
            toast.warning(
              "Complaint reopened, but your note wasn't saved. Please add it as a comment.",
            );
          setReason("");
          onReopened?.();
          onOpenChange(false);
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (reopen.isPending) return;
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          const target = getReturnFocus?.();
          if (!target) return;
          e.preventDefault();
          target.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Reopen this complaint?</AlertDialogTitle>
          <AlertDialogDescription>
            The hostel team will look at it again. Tell them what is still not working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <label htmlFor="complaint-reopen-reason" className="text-sm font-medium text-foreground">
            Reason
          </label>
          <Textarea
            id="complaint-reopen-reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (error) setError(null);
            }}
            rows={3}
            maxLength={2000}
            placeholder="e.g. The Wi-Fi stopped working again this evening"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "complaint-reopen-error" : undefined}
            disabled={reopen.isPending}
          />
          {error ? (
            <p id="complaint-reopen-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={reopen.isPending}>Keep resolved</AlertDialogCancel>
          <AlertDialogAction
            disabled={reopen.isPending || !reason.trim()}
            onClick={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {reopen.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            )}
            Reopen complaint
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
