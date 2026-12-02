import { Link } from "@tanstack/react-router";
import { ChevronRight, Clock } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import type { CategoryRow } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { categoryVisual, formatSla } from "../complaint-category";

export type CategoryCardData = Pick<CategoryRow, "id" | "name" | "description" | "sla_minutes">;

export interface CategoryCardProps {
  category: CategoryCardData;
  /** Links to the new-complaint form with this category preselected; otherwise informational. */
  isInteractive: boolean;
}

// The card is its own container: narrow cards (two columns on a phone) stack the
// icon above the text; from 16rem wide the icon sits on the left like the mockup.
const CARD_CLASSES = cn(
  softCardClasses,
  "flex h-full min-h-24 items-start gap-2 p-3 @3xs:items-center sm:p-4",
);

const INTERACTIVE_CLASSES =
  "transition-colors hover:border-primary/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** One complaint category: icon tile, name, description and target time (+ chevron when tappable). */
export function CategoryCard({ category, isInteractive }: CategoryCardProps) {
  const { icon, tone } = categoryVisual(category.name);
  const description = category.description?.trim();
  const sla = category.sla_minutes > 0 ? formatSla(category.sla_minutes) : null;

  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-2.5 @3xs:flex-row @3xs:items-center @3xs:gap-3">
        <IconTile icon={icon} tone={tone} size="md" />
        <span className="block min-w-0 flex-1">
          <span className="block break-words font-semibold leading-snug text-foreground">
            {category.name}
          </span>
          {description ? (
            <span className="mt-0.5 block break-words text-sm leading-snug text-muted-foreground">
              {description}
            </span>
          ) : null}
          {sla ? (
            <span className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Target time: {sla}
            </span>
          ) : null}
        </span>
      </span>
      {isInteractive ? (
        <ChevronRight
          className="mt-3 h-5 w-5 shrink-0 text-muted-foreground @3xs:mt-0"
          aria-hidden="true"
        />
      ) : null}
    </>
  );

  return (
    <li className="@container">
      {isInteractive ? (
        <Link
          to="/student/complaints"
          search={{ category: category.id, new: true }}
          className={cn(CARD_CLASSES, INTERACTIVE_CLASSES)}
        >
          {body}
        </Link>
      ) : (
        <div className={CARD_CLASSES}>{body}</div>
      )}
    </li>
  );
}

/** Placeholder grid cell while categories load. */
export function CategoryCardSkeleton() {
  return (
    <li>
      <Skeleton className="h-32 w-full rounded-2xl" />
    </li>
  );
}
