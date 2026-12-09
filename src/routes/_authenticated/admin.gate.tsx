import { createFileRoute } from "@tanstack/react-router";
import { Building2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import { WardenGatePage } from "@/components/warden/WardenGatePage";
import { gateSearchSchema } from "@/schemas/staff-search";
import { usePropertyStore } from "@/stores/property-store";

/**
 * Hostel Admin: the shared Gate page for the active property (owner decision D-ADMIN-GATE).
 * Wardens run the gate day to day; the admin lands here from a fallback gate alert (no warden can
 * act) or an escalation (a pass waited too long), with `?passId=` opening that pass directly.
 * RLS (can_*_gate_passes / visitors) and the server functions remain the real boundary.
 */
export const Route = createFileRoute("/_authenticated/admin/gate")({
  validateSearch: gateSearchSchema,
  component: AdminGatePage,
});

function AdminGatePage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);

  if (!propertyId) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Card className="max-w-md rounded-2xl border-border/80 p-8 text-center shadow-card-ambient">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <Building2 className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 font-display text-xl font-semibold text-foreground">Gate</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Select a property from the switcher first.
          </p>
        </Card>
      </div>
    );
  }

  // Remount per property so tabs, filters and dialogs never leak across properties.
  return <WardenGatePage key={propertyId} adminPropertyId={propertyId} />;
}
