import { Loader2, MessageSquareText, RotateCw, Star } from "lucide-react";

import { TonePill, softCardClasses, type StudentTone } from "@/components/student/ui";
import { mealPresentation, ratingPresentation } from "@/components/student/mess/meals";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { averageRating, type FeedbackRow, type MenuWithChildren } from "./mess-data";

export interface MenuFeedbackSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  menu: MenuWithChildren;
  feedback: ReadonlyArray<FeedbackRow>;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

const DATE_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** Tone per rating word: positive green, neutral amber, negative red. */
function ratingTone(rating: number): StudentTone {
  if (rating >= 4) return "success";
  if (rating === 3) return "warning";
  return "danger";
}

/** Students' ratings and comments for one menu, newest first, with a summary row. */
export function MenuFeedbackSheet({
  open,
  onOpenChange,
  menu,
  feedback,
  isLoading,
  isError,
  onRetry,
}: MenuFeedbackSheetProps) {
  const isMobile = useIsMobile();
  const meal = mealPresentation(menu.meal);
  const avg = averageRating(feedback);
  const sorted = [...feedback].sort((a, b) => b.created_at.localeCompare(a.created_at));
  // Same four faces students pick from (a legacy 2-star rating counts as "Poor").
  const buckets = [5, 4, 3, 1].map((rating) => {
    const p = ratingPresentation(rating);
    return {
      ...p,
      rating,
      count: feedback.filter((f) => ratingPresentation(f.rating).label === p.label).length,
    };
  });

  let body;
  if (isLoading) {
    body = (
      <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading feedback…
      </div>
    );
  } else if (isError) {
    body = (
      <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center">
        <p className="text-sm text-muted-foreground">Couldn&apos;t load feedback.</p>
        <Button type="button" variant="outline" className="h-10 rounded-xl" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" /> Try again
        </Button>
      </div>
    );
  } else if (feedback.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
        <MessageSquareText className="h-6 w-6 text-primary" aria-hidden="true" />
        <p className="font-medium text-foreground">No feedback yet</p>
        <p>Ratings appear here once students rate this meal.</p>
      </div>
    );
  } else {
    body = (
      <div className="space-y-4">
        <div className={cn(softCardClasses, "flex flex-wrap items-center gap-3 p-4")}>
          <span className="inline-flex items-center gap-1.5 font-display text-2xl font-bold text-foreground">
            <Star className="h-5 w-5 text-warning" aria-hidden="true" />
            {avg}
            <span className="text-sm font-medium text-muted-foreground">/ 5</span>
          </span>
          <span className="text-sm text-muted-foreground">
            from {feedback.length.toLocaleString("en-IN")} rating{feedback.length === 1 ? "" : "s"}
          </span>
          <ul className="flex w-full flex-wrap gap-1.5" aria-label="Ratings by type">
            {buckets.map((b) => (
              <li key={b.label}>
                <TonePill tone={b.count > 0 ? ratingTone(b.rating) : "muted"} icon={b.icon}>
                  {b.label} · {b.count.toLocaleString("en-IN")}
                </TonePill>
              </li>
            ))}
          </ul>
        </div>
        <ul className="space-y-2">
          {sorted.map((f) => {
            const p = ratingPresentation(f.rating);
            return (
              <li
                key={`${f.student_id}-${f.created_at}`}
                className="space-y-1.5 rounded-2xl border border-border/70 p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-semibold text-foreground">
                    {f.students?.full_name ?? "Student"}
                  </span>
                  <TonePill tone={ratingTone(f.rating)} icon={p.icon}>
                    {p.label} · {f.rating}/5
                  </TonePill>
                </div>
                {f.comment ? <p className="text-sm text-foreground">{f.comment}</p> : null}
                <p className="text-xs text-muted-foreground">
                  <time dateTime={f.created_at}>{DATE_TIME.format(new Date(f.created_at))}</time>
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-5 overflow-y-auto",
          isMobile ? "max-h-[88dvh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="pr-8 text-left">
          <SheetTitle>{meal.label} feedback</SheetTitle>
          <SheetDescription>
            {menu.title ? `${menu.title} · ` : ""}What students said about this meal.
          </SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}
