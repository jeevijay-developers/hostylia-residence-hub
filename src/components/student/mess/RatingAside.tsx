import { CircleMinus, Star } from "lucide-react";

import { TonePill } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";

/** The student's own rating for a past meal (Meal History rows). Read-only. */
export function RatingAside({
  rating,
  isLoading,
  isError,
}: {
  rating: number | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  if (isLoading) return <Skeleton className="h-5 w-14 rounded-full" />;
  // Don't claim "Not rated" when the ratings simply failed to load.
  if (isError) return null;
  if (rating === undefined) {
    return (
      <TonePill tone="muted" icon={CircleMinus}>
        Not rated
      </TonePill>
    );
  }
  return (
    <TonePill tone="warning" icon={Star}>
      <span className="sr-only">Your rating: </span>
      {rating}/5
    </TonePill>
  );
}
