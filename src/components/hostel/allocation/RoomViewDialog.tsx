import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  Ban,
  BedSingle,
  CheckCircle2,
  Circle,
  Settings2,
  User,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import type { BedTile } from "@/components/hostel/BedGrid";
import { RoomStatusPill } from "@/components/hostel/allocation/RoomAllocationCard";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import type { allocationStudentLink, roomsBedsLink } from "@/lib/allocation-access";
import { roomTitle, type AllocationRoom } from "@/lib/allocation-overview";
import { describeBedRestriction } from "@/lib/bed-label";
import { BED_HOLDING, useRoomStays, type BedStatusValue } from "@/lib/rooms-beds";
import { cn } from "@/lib/utils";

const BED_META: Record<BedStatusValue, { label: string; icon: LucideIcon; className: string }> = {
  OCCUPIED: {
    label: "Occupied",
    icon: CheckCircle2,
    className: "text-bed-occupied dark:text-success",
  },
  VACANT: { label: "Vacant", icon: Circle, className: "text-bed-vacant" },
  MAINTENANCE: {
    label: "Maintenance",
    icon: Wrench,
    className: "text-bed-maintenance dark:text-warning",
  },
  BLOCKED: { label: "Blocked", icon: Ban, className: "text-bed-blocked dark:text-destructive" },
};

const STAY_LABEL: Record<string, string> = {
  PENDING_AGREEMENT: "Pending agreement",
  PENDING_PAYMENT: "Pending payment",
  ACTIVE: "Active",
  NOTICE_GIVEN: "Notice given",
  MOVE_OUT_INSPECTION: "Move-out inspection",
};

/** A room's beds and who holds each one, with allocate / change-bed shortcuts. */
export function RoomViewDialog({
  room,
  onOpenChange,
  onAllocateBed,
  onChangeBed,
  manageBedsLink,
  studentLink,
}: {
  room: AllocationRoom | null;
  onOpenChange: (open: boolean) => void;
  /** Omitted when the user may not allocate (the button is hidden). */
  onAllocateBed?: (bed: BedTile) => void;
  /** Omitted when the user may not swap beds (the button is hidden). */
  onChangeBed?: (studentId: string) => void;
  /** "Manage beds" target (Rooms & Beds in this area); null hides it. */
  manageBedsLink: ReturnType<typeof roomsBedsLink>;
  /** The occupant's profile in this area; omitted when the user can't open profiles. */
  studentLink?: (studentId: string) => ReturnType<typeof allocationStudentLink>;
}) {
  const staysQ = useRoomStays(room?.id ?? null);
  const occupants = useMemo(() => {
    const map = new Map<string, { studentId: string; name: string; status: string }>();
    for (const s of staysQ.data ?? []) {
      if (!BED_HOLDING.includes(s.status) || !s.student || map.has(s.bed_id)) continue;
      map.set(s.bed_id, { studentId: s.student.id, name: s.student.full_name, status: s.status });
    }
    return map;
  }, [staysQ.data]);

  const canAllocate = room?.roomStatus === "ACTIVE";

  return (
    <Dialog open={!!room} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{room ? roomTitle(room) : "Room"}</DialogTitle>
          {room ? (
            <DialogDescription>
              {[room.blockName, room.floorName].filter(Boolean).join(" · ") || "Room details"} ·{" "}
              {room.counts.occupied} of {room.counts.beds} beds occupied
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {room ? (
          <div className="space-y-3">
            <RoomStatusPill status={room.status} />
            {room.beds.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
                This room has no beds yet.
              </p>
            ) : (
              <ul className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
                {room.beds.map((bed) => {
                  const meta = BED_META[bed.status];
                  const Icon = meta.icon;
                  const occupant = occupants.get(bed.id);
                  const restriction = describeBedRestriction(bed);
                  return (
                    <li key={bed.id} className="flex items-center gap-3 p-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-muted text-sm font-semibold text-foreground">
                        {bed.code}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={cn(
                            "flex items-center gap-1.5 text-sm font-medium",
                            meta.className,
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          {meta.label}
                        </p>
                        {bed.status === "OCCUPIED" ? (
                          staysQ.isLoading ? (
                            <Skeleton className="mt-1 h-3.5 w-32" />
                          ) : occupant ? (
                            <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                              <User className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                {studentLink ? (
                                  <Link
                                    {...studentLink(occupant.studentId)}
                                    className="font-medium text-foreground hover:text-primary hover:underline"
                                  >
                                    {occupant.name}
                                  </Link>
                                ) : (
                                  occupant.name
                                )}{" "}
                                · {STAY_LABEL[occupant.status] ?? occupant.status}
                              </span>
                            </p>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              {staysQ.isError
                                ? "Couldn't load the occupant"
                                : "Occupant not visible"}
                            </p>
                          )
                        ) : restriction ? (
                          <p className="truncate text-xs text-muted-foreground">{restriction}</p>
                        ) : null}
                      </div>
                      {bed.status === "VACANT" && canAllocate && onAllocateBed ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-lg"
                          onClick={() =>
                            onAllocateBed({
                              id: bed.id,
                              code: bed.code,
                              status: bed.status,
                              roomNumber: room.roomNumber,
                              notes: bed.notes,
                              maintenanceUntil: bed.maintenanceUntil,
                            })
                          }
                        >
                          <BedSingle className="h-4 w-4" /> Allocate
                        </Button>
                      ) : occupant && onChangeBed ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="rounded-lg"
                          onClick={() => onChangeBed(occupant.studentId)}
                        >
                          <ArrowRightLeft className="h-4 w-4" /> Change bed
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {manageBedsLink ? (
            <Button asChild variant="outline">
              <Link {...manageBedsLink}>
                <Settings2 className="h-4 w-4" /> Manage beds
              </Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
