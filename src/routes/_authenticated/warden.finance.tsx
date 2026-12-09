import { Navigate, createFileRoute } from "@tanstack/react-router";
import { ShieldOff } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { WardenDesktopStateCard } from "@/components/warden/finance/WardenDesktopStateCard";
import { WardenScreen } from "@/components/warden/ui";
import { Skeleton } from "@/components/ui/skeleton";
import { wardenHasAnyFinance } from "@/lib/finance-access";
import { useWardenPermissions } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/warden/finance")({
  head: () => ({ meta: [{ title: "Finance — Hostylia" }] }),
  component: WardenFinancePage,
});

/**
 * /warden/finance — kept so old links and bookmarks still land somewhere sensible. A Warden's only
 * finance access is the optional Cash collection toggle (PRM1 + owner decision 2026-12-09: "View
 * dues" invoices_view + "Collect" payments_create, both off by default), and its one page is
 * /warden/invoices ("Collect payments"), so a Warden with "View dues" is sent there. Without it the
 * Warden sees the no-access card. Fee plans, payment history, refunds and revenue / collection
 * reports are never Warden pages (their keys are not in the Warden catalog). No sidebar item points
 * here; the "Collect payments" item goes straight to /warden/invoices. UX only — RLS is the boundary.
 */
function WardenFinancePage() {
  const { can, isLoading } = useWardenPermissions();

  if (isLoading) {
    return (
      <WardenScreen title="Finance" width="wide">
        <div className="space-y-5" aria-busy="true" aria-label="Loading finance">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }

  if (wardenHasAnyFinance(can)) return <Navigate to="/warden/invoices" replace />;

  return (
    <WardenScreen title="Finance" width="wide">
      <div>
        <div
          className={cn(
            softCardClasses,
            "flex flex-col items-center gap-3 p-8 text-center lg:hidden",
          )}
          role="alert"
        >
          <IconTile icon={ShieldOff} tone="danger" shape="circle" />
          <p className="max-w-md text-sm text-foreground">
            You don&apos;t have access to Finance. Your Hostel Admin can turn on Cash collection for
            you under Customize permissions.
          </p>
        </div>
        <WardenDesktopStateCard
          icon={ShieldOff}
          tone="danger"
          isAlert
          title="No access to Finance"
          description="You don't have access to Finance. Your Hostel Admin can turn on Cash collection for you under Customize permissions."
        />
      </div>
    </WardenScreen>
  );
}
