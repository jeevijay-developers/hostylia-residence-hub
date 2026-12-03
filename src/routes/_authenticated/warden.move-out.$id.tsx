import { createFileRoute } from "@tanstack/react-router";
import { ShieldOff } from "lucide-react";

import { MoveOutWizard } from "@/components/students/MoveOutWizard";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenScreen } from "@/components/warden/ui";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/move-out/$id")({
  head: () => ({ meta: [{ title: "Move out — Hostylia" }] }),
  component: WardenMoveOutPage,
});

const SCREEN_TITLE = "Move-out";

/**
 * Same wizard Admin uses (shared component, not a copy). Access is gated on
 * the Warden's allocations_edit grant here for UX; the real authorization is
 * inside complete_move_out() (tenant/property/block scope + allocations_edit).
 * A narrower column than other warden screens: it is a single-column form.
 */
function WardenMoveOutPage() {
  const { id } = Route.useParams();
  const { can, isLoading } = useWardenPermissions();

  if (isLoading) {
    return (
      <WardenScreen title={SCREEN_TITLE} className="max-w-4xl">
        <div className="space-y-5" aria-busy="true" aria-label="Loading move-out">
          <Skeleton className="h-[72px] rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }
  if (!can("allocations_edit")) {
    return (
      <WardenScreen title={SCREEN_TITLE} className="max-w-4xl">
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <ShieldOff className="mx-auto h-6 w-6 text-destructive" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            Access denied — you don't have permission to move students out.
          </p>
        </div>
      </WardenScreen>
    );
  }
  // The wizard's PageHeader renders the sr-only <h1> under the Warden layout.
  return (
    <WardenScreen className="max-w-4xl">
      <MoveOutWizard studentId={id} area="warden" canInitiateRefund={can("refunds")} />
    </WardenScreen>
  );
}
