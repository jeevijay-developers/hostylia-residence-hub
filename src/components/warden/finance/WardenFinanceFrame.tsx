import type { ReactNode } from "react";
import { Building2 } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { WardenDesktopStateCard } from "@/components/warden/finance/WardenDesktopStateCard";
import { WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface WardenFinanceFrameProps {
  /** Screen name for the sr-only <h1> in the loading / no-property states. */
  title: string;
  /**
   * True when `children` renders its own sr-only <h1> (a FinancePageHeader under the Warden
   * PageChromeProvider) — then the frame adds none, so the screen never has two.
   */
  hasOwnHeading?: boolean;
  /** Permissions / property still resolving. */
  isLoading: boolean;
  /** The Warden's assigned property, or null when none. */
  propertyId: string | null;
  children: (propertyId: string) => ReactNode;
}

/**
 * No property assigned yet: a friendly empty card (never an error). Phones keep the student-kit
 * card; lg+ shows the reference module-card state instead.
 */
export function WardenNoPropertyCard() {
  return (
    <div>
      <div
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 p-8 text-center lg:hidden",
        )}
      >
        <IconTile icon={Building2} tone="muted" shape="circle" />
        <p className="text-sm text-foreground">
          No property is assigned to your account yet — contact your Hostel Admin.
        </p>
      </div>
      <WardenDesktopStateCard
        icon={Building2}
        title="No property assigned"
        description="No property is assigned to your account yet — contact your Hostel Admin."
      />
    </div>
  );
}

/**
 * Shared frame for the Warden finance sub-pages (fee plans, invoices, payments,
 * refunds, revenue): WardenScreen column, a skeleton while permissions resolve
 * (never a blank screen), the no-property card, then the page. Gating itself is
 * unchanged — each route's StaffModuleGuard and RLS remain the boundary.
 *
 * Full shell width ("wide", like Allocations / Attendance / Complaints): the default max-w-6xl
 * (1152px) cap only ever bites above ~1200px viewports, so phones and tablets are unchanged.
 */
export function WardenFinanceFrame({
  title,
  hasOwnHeading = true,
  isLoading,
  propertyId,
  children,
}: WardenFinanceFrameProps) {
  if (isLoading) {
    return (
      <WardenScreen title={title} width="wide">
        <div className="space-y-4" aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }
  if (!propertyId) {
    return (
      <WardenScreen title={title} width="wide">
        <WardenNoPropertyCard />
      </WardenScreen>
    );
  }
  return (
    <WardenScreen title={hasOwnHeading ? undefined : title} width="wide">
      {children(propertyId)}
    </WardenScreen>
  );
}
