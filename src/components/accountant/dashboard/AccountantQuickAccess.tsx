import { useId } from "react";
import type { LinkProps } from "@tanstack/react-router";

import { useAccountantNav } from "@/components/accountant/ui";
import { QuickActionGrid, QuickActionTile, SectionTitle } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * "Quick access" grid of the accountant's permitted secondary modules (the ones
 * not on the mobile bottom bar: Fee Plans, Deposit Ledger, Attendance,
 * Complaints, Gate, Notices, Mess, Reports — each only when granted). On phones
 * this sits where the old hamburger sheet's links were one tap away; on desktop
 * it mirrors the sidebar. Same filter as the layout (useAccountantNav), so the
 * two never drift apart. UX only — every route keeps its StaffModuleGuard + RLS.
 */
export function AccountantQuickAccess({
  className,
  gridClassName,
}: {
  className?: string;
  /**
   * Extra grid classes (merged after the 3-column / sm:4-column default), e.g.
   * fewer columns in a narrow column. Phones get 3 columns (like the warden's
   * Quick access) so "Attendance" / "Complaints" never break mid-word at 360px.
   */
  gridClassName?: string;
}) {
  const headingId = useId();
  const { secondaryItems, isLoading } = useAccountantNav();

  if (!isLoading && secondaryItems.length === 0) return null;

  return (
    <section aria-labelledby={headingId} className={cn("space-y-3", className)}>
      <SectionTitle id={headingId} title="Quick access" />
      {isLoading ? (
        <div
          className={cn("grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3", gridClassName)}
          aria-busy="true"
        >
          <span className="sr-only">Loading shortcuts</span>
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
          ))}
        </div>
      ) : (
        <QuickActionGrid
          label="Quick access"
          className={cn("grid-cols-3 sm:grid-cols-4", gridClassName)}
        >
          {/* NavItem.to is a plain string from dashboard-nav (real /accountant/* routes). */}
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
