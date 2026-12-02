import {
  AlertCircle,
  BedDouble,
  Building2,
  DoorClosed,
  Layers,
  MinusCircle,
  RotateCw,
  Rows3,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DataStrip, ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

export interface HostelStayCardProps {
  model: StudentProfileModel;
}

/**
 * Read-only hostel stay: the property plus the open allocation's block, floor,
 * room and bed (same `student-property` / `my-current-allocation` queries the
 * header strip uses). Loading, error + retry and "not allocated" states.
 */
export function HostelStayCard({ model }: HostelStayCardProps) {
  return (
    <ProfileSectionCard
      icon={BedDouble}
      tone="primary"
      title="Hostel Stay"
      summary="Building, block, floor, room and bed"
    >
      <HostelStayBody placement={model.placement} />
    </ProfileSectionCard>
  );
}

function HostelStayBody({ placement }: { placement: StudentProfileModel["placement"] }) {
  if (placement.isLoading) {
    return (
      <div
        aria-busy="true"
        className="grid grid-cols-2 gap-4 rounded-xl border border-border/60 bg-muted/50 p-3 sm:grid-cols-4 sm:p-4"
      >
        <span className="sr-only" role="status">
          Loading your room details…
        </span>
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-20" />
          </div>
        ))}
      </div>
    );
  }

  // Only a failed allocation query (with no cached bed) replaces the stay with
  // the error state. A failed building-name lookup keeps block / floor / room /
  // bed (or "Not allocated") visible with an inline retry — like the old page,
  // where a failed property lookup only blanked the name.
  if (placement.allocError && !placement.isAllocated) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
      >
        <p className="flex items-center gap-2 text-sm font-medium text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Could not load your room details.
        </p>
        <Button type="button" variant="outline" className="min-h-10" onClick={placement.retry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
      </div>
    );
  }

  if (!placement.isAllocated) {
    return (
      <div className="space-y-3">
        {placement.propertyName ? (
          <DataStrip
            columns={1}
            cells={[{ icon: Building2, label: "Building", value: placement.propertyName }]}
          />
        ) : null}
        <p className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/50 p-3 text-sm text-muted-foreground sm:p-4">
          <MinusCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Not allocated — no room or bed has been assigned to you yet.
        </p>
        {placement.isError ? <PlacementRetryNotice placement={placement} /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <DataStrip
        columns={4}
        cells={[
          { icon: Layers, label: "Block", value: placement.blockName },
          { icon: Rows3, label: "Floor", value: placement.floorName },
          { icon: DoorClosed, label: "Room", value: placement.roomNumber },
          { icon: BedDouble, label: "Bed", value: placement.bedCode },
          { icon: Building2, label: "Building", value: placement.propertyName, isWide: true },
        ]}
      />
      {placement.isError ? <PlacementRetryNotice placement={placement} /> : null}
    </div>
  );
}

/** Inline retry when the stay is shown but one of its queries failed. */
function PlacementRetryNotice({ placement }: { placement: StudentProfileModel["placement"] }) {
  const message =
    placement.propertyError && !placement.propertyName
      ? "Could not load your building name."
      : "Could not refresh your room details.";
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-xl border border-destructive/20 bg-destructive/5 p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-center gap-2 text-sm font-medium text-destructive">
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        {message}
      </p>
      <Button type="button" variant="outline" className="min-h-10" onClick={placement.retry}>
        <RotateCw className="h-4 w-4" aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}
