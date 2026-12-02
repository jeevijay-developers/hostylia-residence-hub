import type { ReactNode } from "react";
import { AlertCircle, CalendarClock, RotateCw, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatServeTime } from "@/lib/ops";
import { cn } from "@/lib/utils";
import {
  formatMenuDate,
  groupByDate,
  mealPresentation,
  menuItemNames,
  menuTitle,
  relativeDayLabel,
  type MessMenuLike,
} from "./meals";

export interface MenuSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** Menus already sorted in the order the days should appear. */
  menus: ReadonlyArray<MessMenuLike>;
  today: string;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  emptyIcon: LucideIcon;
  emptyText: string;
  /** Extra trailing content per meal row (e.g. the student's rating in Meal History). */
  renderAside?: (menu: MessMenuLike) => ReactNode;
  /** Shown above the list (e.g. "ratings unavailable"). */
  notice?: ReactNode;
}

/** Bottom sheet (phones) / side sheet (desktop) listing published menus grouped by day. */
export function MenuSheet({
  open,
  onOpenChange,
  title,
  description,
  menus,
  today,
  isLoading,
  isError,
  onRetry,
  emptyIcon: EmptyIcon,
  emptyText,
  renderAside,
  notice,
}: MenuSheetProps) {
  const isMobile = useIsMobile();
  const groups = groupByDate(menus);

  let body: ReactNode;
  if (isLoading) {
    body = (
      <div className="space-y-3" aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-20 w-full rounded-2xl" />
        ))}
      </div>
    );
  } else if (isError) {
    body = (
      <div
        role="alert"
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 p-6 text-center text-sm text-muted-foreground",
        )}
      >
        <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
        <p>We couldn&apos;t load the menus.</p>
        <Button type="button" variant="outline" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  } else if (groups.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <EmptyIcon className="h-6 w-6 text-primary" aria-hidden="true" />
        <p>{emptyText}</p>
      </div>
    );
  } else {
    body = (
      <div className="space-y-5">
        {notice}
        {groups.map((g) => (
          <section key={g.date} aria-labelledby={`mess-day-${g.date}`}>
            <h3
              id={`mess-day-${g.date}`}
              className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-foreground"
            >
              {relativeDayLabel(g.date, today)}
              <span className="text-xs font-normal text-muted-foreground">
                {formatMenuDate(g.date)}
              </span>
            </h3>
            <ul className="space-y-2">
              {g.menus.map((m) => (
                <MenuSheetRow key={m.id} menu={m} aside={renderAside?.(m)} />
              ))}
            </ul>
          </section>
        ))}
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
        <SheetHeader className="text-left">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
}

function MenuSheetRow({ menu, aside }: { menu: MessMenuLike; aside: ReactNode }) {
  const p = mealPresentation(menu.meal);
  const title = menuTitle(menu);
  const items = menuItemNames(menu);
  return (
    <li className="flex gap-3 rounded-2xl border border-border/70 bg-card p-3">
      <IconTile icon={p.icon} tone={p.tone} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">
            {p.label}
            {title ? <span className="font-normal text-muted-foreground"> · {title}</span> : null}
          </p>
          {aside ? <div className="shrink-0">{aside}</div> : null}
        </div>
        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {formatServeTime(menu.serve_time)}
        </p>
        <p className="mt-1 text-sm text-foreground">
          {items.length > 0 ? (
            items.join(", ")
          ) : (
            <span className="text-muted-foreground">Items not listed</span>
          )}
        </p>
      </div>
    </li>
  );
}
