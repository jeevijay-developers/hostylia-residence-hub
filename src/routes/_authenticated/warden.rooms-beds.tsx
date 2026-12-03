import { createFileRoute } from "@tanstack/react-router";
import { Building2 } from "lucide-react";

import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { RoomsBedsBoard } from "@/components/hostel/RoomsBedsBoard";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenScreen } from "@/components/warden/ui";
import { useWardenPermissions } from "@/lib/staff-scope";

export const Route = createFileRoute("/_authenticated/warden/rooms-beds")({
  head: () => ({ meta: [{ title: "Rooms & Beds — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="WARDEN" module="rooms_beds_view">
      <WardenRoomsBedsPage />
    </StaffModuleGuard>
  ),
});

const SCREEN_TITLE = "Rooms & Beds";

function WardenRoomsBedsPage() {
  const { propertyId, can, isLoading } = useWardenPermissions();

  if (isLoading) {
    return (
      <WardenScreen width="wide" title={SCREEN_TITLE}>
        <div className="space-y-5" aria-busy="true" aria-label="Loading rooms and beds">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </WardenScreen>
    );
  }

  if (!propertyId) {
    return (
      <WardenScreen width="wide" title={SCREEN_TITLE}>
        <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
          <Building2 className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm text-foreground">
            No property assigned to your account yet — contact your Hostel Admin.
          </p>
        </div>
      </WardenScreen>
    );
  }

  // RoomsBedsBoard renders the sr-only <h1> itself (in every state) under the Warden layout.
  return (
    <WardenScreen width="wide">
      <RoomsBedsBoard
        propertyId={propertyId}
        canCreate={can("rooms_beds_create")}
        canManageBedStatus={can("rooms_beds_edit")}
      />
    </WardenScreen>
  );
}
