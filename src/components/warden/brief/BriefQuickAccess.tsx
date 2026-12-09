import { useId } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";

import { QuickActionGrid, QuickActionTile, SectionTitle } from "@/components/student/ui";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useWardenNav } from "@/components/warden/ui";
import type { NavItem } from "@/lib/dashboard-nav";
import { cn } from "@/lib/utils";

/** Desktop shortcut tile — same look as the Staff "Quick actions" card tiles. */
const cardTileClass =
  "flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border/80 bg-card px-2 py-3 text-center text-sm font-medium text-foreground transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export interface QuickAccessPanelProps {
  /** The permitted secondary modules (from the role's nav hook — useWardenNav / useAccountantNav). */
  items: NavItem[];
  /** The role's permission bag is still resolving: show tile skeletons. */
  isLoading: boolean;
  className?: string;
  /** Extra grid classes (merged after the 3-column default), e.g. fewer columns in a narrow column. */
  gridClassName?: string;
  /** "soft" = phone student-kit section (default); "card" = desktop shadcn Card. */
  variant?: "soft" | "card";
  /** Tile skeletons while loading (match the usual number of shortcuts). */
  skeletonCount?: number;
}

/**
 * The staff dashboards' "Quick access" shortcut grid — shared by the Warden Daily Brief
 * (BriefQuickAccess) and the Accountant Dashboard (AccountantQuickAccess), so both homes look
 * the same. Presentational only: each role passes its own permission-filtered nav items. Renders
 * nothing once loaded with no items. UX only — every route keeps its own StaffModuleGuard and RLS.
 */
export function QuickAccessPanel({
  items,
  isLoading,
  className,
  gridClassName,
  variant = "soft",
  skeletonCount = 6,
}: QuickAccessPanelProps) {
  const headingId = useId();

  if (!isLoading && items.length === 0) return null;

  if (variant === "card") {
    return (
      <Card
        role="region"
        aria-labelledby={headingId}
        className={cn("rounded-2xl border-border/80 shadow-card-ambient", className)}
      >
        <CardHeader className="pb-3">
          <h2
            id={headingId}
            className="flex items-center gap-2.5 text-base font-semibold leading-none tracking-tight text-foreground"
          >
            <LayoutGrid className="h-5 w-5 text-primary" aria-hidden="true" />
            Quick access
          </h2>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className={cn("grid grid-cols-3 gap-2.5", gridClassName)} aria-busy="true">
              <span className="sr-only">Loading shortcuts</span>
              {Array.from({ length: skeletonCount }).map((_, i) => (
                <Skeleton key={i} className="h-[92px] rounded-xl" />
              ))}
            </div>
          ) : (
            <ul className={cn("grid grid-cols-3 gap-2.5", gridClassName)} aria-label="Quick access">
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to} className="min-w-0">
                    {/* NavItem.to is a plain string from dashboard-nav (real role routes). */}
                    <Link to={item.to as LinkProps["to"]} className={cardTileClass}>
                      <Icon className="h-6 w-6 text-primary" aria-hidden="true" />
                      <span className="leading-tight">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <section aria-labelledby={headingId} className={cn("space-y-3", className)}>
      <SectionTitle id={headingId} title="Quick access" />
      {isLoading ? (
        <div className={cn("grid grid-cols-3 gap-2 sm:gap-3", gridClassName)} aria-busy="true">
          <span className="sr-only">Loading shortcuts</span>
          {Array.from({ length: skeletonCount }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
          ))}
        </div>
      ) : (
        <QuickActionGrid label="Quick access" className={cn("grid-cols-3", gridClassName)}>
          {/* NavItem.to is a plain string from dashboard-nav (real role routes). */}
          {items.map((item) => (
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

/**
 * "Quick access" grid of the warden's permitted secondary modules (the ones
 * that are not on the mobile bottom bar: Allocations, Finance, Notices, Mess,
 * Reports — each only when granted). On phones this replaces the old
 * hamburger sheet; on desktop (`variant="card"`) it is a shadcn Card of
 * shortcut tiles beside the sidebar. Same filter as the layout (useWardenNav),
 * so the two never drift apart. UX only — every route keeps its own
 * StaffModuleGuard and RLS.
 */
export function BriefQuickAccess(props: Omit<QuickAccessPanelProps, "items" | "isLoading">) {
  const { secondaryItems, isLoading } = useWardenNav();
  return <QuickAccessPanel {...props} items={secondaryItems} isLoading={isLoading} />;
}
