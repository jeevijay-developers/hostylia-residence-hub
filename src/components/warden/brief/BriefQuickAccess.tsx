import { useId } from "react";
import type { LinkProps } from "@tanstack/react-router";

import { QuickActionGrid, QuickActionTile, SectionTitle } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenNav } from "@/components/warden/ui";
import { cn } from "@/lib/utils";

/**
 * "Quick access" grid of the warden's permitted secondary modules (the ones
 * that are not on the mobile bottom bar: Allocations, Finance, Notices, Mess,
 * Staff, Reports — each only when granted). On phones this replaces the old
 * hamburger sheet; on desktop it mirrors the sidebar. Same filter as the
 * layout (useWardenNav), so the two never drift apart. UX only — every route
 * keeps its own StaffModuleGuard and RLS.
 */
export function BriefQuickAccess({
  className,
  gridClassName,
}: {
  className?: string;
  /** Extra grid classes (merged after the 3-column default), e.g. fewer columns in a narrow column. */
  gridClassName?: string;
}) {
  const headingId = useId();
  const { secondaryItems, isLoading } = useWardenNav();

  if (!isLoading && secondaryItems.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className={cn("space-y-3", className)}>
      <SectionTitle id={headingId} title="Quick access" />
      {isLoading ? (
        <div className={cn("grid grid-cols-3 gap-2 sm:gap-3", gridClassName)} aria-busy="true">
          <span className="sr-only">Loading shortcuts</span>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
          ))}
        </div>
      ) : (
        <QuickActionGrid label="Quick access" className={cn("grid-cols-3", gridClassName)}>
          {/* NavItem.to is a plain string from dashboard-nav (real /warden/* routes). */}
          {secondaryItems.map((item) => (
            <QuickActionTile
              key={item.to}
              to={item.to as LinkProps["to"]}
              icon={item.icon}
              label={item.label}
            />
          ))}
        </QuickActionGrid>
      )}
    </section>
  );
}
