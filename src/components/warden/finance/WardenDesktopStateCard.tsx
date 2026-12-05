import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Desktop (lg+) empty / denied state in the reference module-card style (Allocations,
 * Attendance, Complaints): a shadcn Card with a muted icon tile, a short title and a one-line
 * description. Always rendered next to the untouched phone state, which carries `lg:hidden`;
 * this one is `hidden lg:block`, so phones never see it.
 */
export function WardenDesktopStateCard({
  icon: Icon,
  title,
  description,
  tone = "muted",
  isAlert = false,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  /** "danger" for permission denials (colour + icon + text, never colour alone). */
  tone?: "muted" | "danger";
  isAlert?: boolean;
}) {
  return (
    <Card
      className="hidden rounded-2xl border-border/80 shadow-card-ambient lg:block"
      role={isAlert ? "alert" : undefined}
    >
      <CardContent className="flex flex-col items-center px-6 py-14 text-center">
        <span
          className={cn(
            "grid h-12 w-12 place-items-center rounded-2xl",
            tone === "danger"
              ? "bg-destructive/10 text-destructive"
              : "bg-muted text-muted-foreground",
          )}
        >
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-medium text-foreground">{title}</p>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{description}</p>
      </CardContent>
    </Card>
  );
}
