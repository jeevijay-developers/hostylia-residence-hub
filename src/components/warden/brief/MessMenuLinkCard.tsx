import { Link } from "@tanstack/react-router";
import { ChevronRight, Utensils } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

/**
 * Daily Brief shortcut to publish or update today's mess menu (same target as before).
 * `variant="card"` (desktop, lg+) uses the reference card look: bordered card, 48px
 * icon tile; the phone soft card is unchanged.
 */
export function MessMenuLinkCard({ variant = "soft" }: { variant?: "soft" | "card" }) {
  if (variant === "card") {
    return (
      <Link
        to="/warden/mess"
        className="flex min-h-16 items-center gap-3.5 rounded-2xl border border-border/80 bg-card p-4 text-card-foreground shadow-card-ambient transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"
        >
          <Utensils className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-foreground">Manage mess menu</p>
          <p className="text-sm text-muted-foreground">Publish or update today&apos;s menu</p>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    );
  }

  return (
    <Link
      to="/warden/mess"
      className={cn(
        softCardClasses,
        "flex min-h-16 items-center gap-3 p-4 transition-colors hover:border-primary/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <IconTile icon={Utensils} tone="violet" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">Manage mess menu</p>
        <p className="text-sm text-muted-foreground">Publish or update today&apos;s menu</p>
      </div>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
