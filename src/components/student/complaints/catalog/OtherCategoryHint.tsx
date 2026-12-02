import { Link } from "@tanstack/react-router";
import { ChevronRight, Info } from "lucide-react";

import { toneSurfaceClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export interface OtherCategoryHintProps {
  /** The property's catch-all category ("Other"). */
  category: { id: string; name: string };
  /** Make the card a link to the form with this category preselected. */
  isInteractive: boolean;
}

const CARD_CLASSES = cn(
  "flex items-center gap-3 rounded-2xl border p-4 text-sm",
  toneSurfaceClasses.primary,
);

/** "Not sure which category to choose?" tip pointing at the catch-all category. */
export function OtherCategoryHint({ category, isInteractive }: OtherCategoryHintProps) {
  const body = (
    <>
      <Info className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-foreground">
          Not sure which category to choose?
        </span>
        <span className="mt-0.5 block text-muted-foreground">
          Select &ldquo;{category.name}&rdquo; and describe your issue in detail.
        </span>
      </span>
      {isInteractive ? (
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      ) : null}
    </>
  );

  if (!isInteractive) return <aside className={CARD_CLASSES}>{body}</aside>;

  return (
    <Link
      to="/student/complaints"
      search={{ category: category.id, new: true }}
      className={cn(
        CARD_CLASSES,
        "transition-colors hover:border-primary/40 hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {body}
    </Link>
  );
}
