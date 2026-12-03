import type { ReactNode } from "react";
import { Building2 } from "lucide-react";

import { AccountantScreen } from "@/components/accountant/ui";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface AccountantFinanceFrameProps {
  /** Screen name for the sr-only <h1> (loading / no-property states, and `hasOwnHeading=false`). */
  title: string;
  /**
   * True when `children` renders its own sr-only <h1> (a FinancePageHeader / ModulePageHeader /
   * PageHeader under the Accountant layout's PageChromeProvider) — then the frame adds none, so
   * the screen never has two.
   */
  hasOwnHeading?: boolean;
  /** Property and/or permissions still resolving. */
  isLoading: boolean;
  /** The Accountant's assigned property, or null when none. */
  propertyId: string | null;
  /** "wide" = full shell width (see AccountantScreen). */
  width?: "default" | "wide";
  children: (propertyId: string) => ReactNode;
}

/** No property assigned yet: a friendly empty card (never an error). */
export function AccountantNoPropertyCard() {
  return (
    <div className={cn(softCardClasses, "flex flex-col items-center gap-3 p-8 text-center")}>
      <IconTile icon={Building2} tone="muted" shape="circle" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">No property assigned yet</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Your account isn't linked to a property — contact your Hostel Admin.
        </p>
      </div>
    </div>
  );
}

/**
 * Shared frame for the Accountant finance screens (invoices, payments, refunds, fee plans,
 * deposit ledger): AccountantScreen column, a skeleton while the property / permissions resolve
 * (never a blank screen), the no-property card, then the page. Gating is unchanged — each
 * route's StaffModuleGuard (where it has one) and RLS remain the boundary.
 */
export function AccountantFinanceFrame({
  title,
  hasOwnHeading = true,
  isLoading,
  propertyId,
  width = "default",
  children,
}: AccountantFinanceFrameProps) {
  if (isLoading) {
    return (
      <AccountantScreen title={title} width={width}>
        <div className="space-y-4" aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </AccountantScreen>
    );
  }
  if (!propertyId) {
    return (
      <AccountantScreen title={title} width={width}>
        <AccountantNoPropertyCard />
      </AccountantScreen>
    );
  }
  return (
    <AccountantScreen title={hasOwnHeading ? undefined : title} width={width}>
      {children(propertyId)}
    </AccountantScreen>
  );
}
