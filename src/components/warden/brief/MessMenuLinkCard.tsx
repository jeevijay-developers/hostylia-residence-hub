import { Link } from "@tanstack/react-router";
import { ChevronRight, Utensils } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

/** Daily Brief shortcut to publish or update today's mess menu (same target as before). */
export function MessMenuLinkCard() {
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
