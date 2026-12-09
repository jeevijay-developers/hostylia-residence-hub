import { Link } from "@tanstack/react-router";
import {
  ArrowRightLeft,
  Ban,
  BedDouble,
  BedSingle,
  CheckCircle2,
  Circle,
  CircleDashed,
  CircleOff,
  CirclePause,
  Eye,
  MoreVertical,
  Settings2,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { roomsBedsLink } from "@/lib/allocation-access";
import {
  roomTitle,
  type AllocationRoom,
  type RoomOccupancyStatus,
} from "@/lib/allocation-overview";
import { cn } from "@/lib/utils";

const STATUS_META: Record<
  RoomOccupancyStatus,
  { label: string; icon: LucideIcon; className: string }
> = {
  OCCUPIED: { label: "Occupied", icon: CheckCircle2, className: "bg-success/15 text-success" },
  PARTIAL: {
    label: "Partially Filled",
    icon: CircleDashed,
    className: "bg-warning/15 text-warning",
  },
  VACANT: { label: "Vacant", icon: Circle, className: "bg-muted text-muted-foreground" },
  MAINTENANCE: {
    label: "Maintenance",
    icon: Wrench,
    className: "bg-bed-maintenance/15 text-bed-maintenance dark:text-warning",
  },
  BLOCKED: { label: "Blocked", icon: Ban, className: "bg-destructive/15 text-destructive" },
  INACTIVE: { label: "Inactive", icon: CirclePause, className: "bg-muted text-muted-foreground" },
  UNAVAILABLE: {
    label: "No free beds",
    icon: CircleOff,
    className: "bg-muted text-muted-foreground",
  },
  NO_BEDS: { label: "No beds", icon: CircleOff, className: "bg-muted text-muted-foreground" },
};

export function RoomStatusPill({ status }: { status: RoomOccupancyStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
        meta.className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

function roomLocation(room: AllocationRoom): string {
  return [room.blockName, room.floorName].filter(Boolean).join(" · ");
}

function OccupancyBar({ room, className }: { room: AllocationRoom; className?: string }) {
  const { beds, occupied } = room.counts;
  const pct = beds > 0 ? Math.round((occupied / beds) * 100) : 0;
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span className="whitespace-nowrap text-sm font-medium tabular-nums text-foreground">
        {occupied} / {beds}
      </span>
      <div
        className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted dark:bg-border"
        role="progressbar"
        aria-label={`${roomTitle(room)}: ${occupied} of ${beds} beds occupied`}
        aria-valuemin={0}
        aria-valuemax={beds}
        aria-valuenow={occupied}
      >
        <div className="h-full rounded-full bg-bed-occupied" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export interface RoomActionHandlers {
  onView: (room: AllocationRoom) => void;
  /** Omitted when the user may not allocate (the menu item is hidden). */
  onAllocate?: (room: AllocationRoom) => void;
  /** Omitted when the user may not swap beds (the menu item is hidden). */
  onChangeBed?: (room: AllocationRoom) => void;
  /** "Manage beds" target (Rooms & Beds in this area); null hides it. */
  manageBedsLink: ReturnType<typeof roomsBedsLink>;
}

function RoomActionsMenu({
  room,
  handlers,
}: {
  room: AllocationRoom;
  handlers: RoomActionHandlers;
}) {
  const { onAllocate, onChangeBed } = handlers;
  const canAllocate = room.roomStatus === "ACTIVE" && room.counts.vacant > 0;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-10 w-10 shrink-0 rounded-lg text-muted-foreground lg:h-8 lg:w-8"
          aria-label={`Actions for ${roomTitle(room)}`}
        >
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => handlers.onView(room)}>
          <Eye className="h-4 w-4" /> View room
        </DropdownMenuItem>
        {onAllocate ? (
          <DropdownMenuItem disabled={!canAllocate} onSelect={() => onAllocate(room)}>
            <BedSingle className="h-4 w-4" /> Allocate a bed here
          </DropdownMenuItem>
        ) : null}
        {onChangeBed ? (
          <DropdownMenuItem
            disabled={room.counts.occupied === 0}
            onSelect={() => onChangeBed(room)}
          >
            <ArrowRightLeft className="h-4 w-4" /> Change bed for an occupant
          </DropdownMenuItem>
        ) : null}
        {handlers.manageBedsLink ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link {...handlers.manageBedsLink}>
                <Settings2 className="h-4 w-4" /> Manage beds
              </Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RoomAllocationCard({
  room,
  handlers,
}: {
  room: AllocationRoom;
  handlers: RoomActionHandlers;
}) {
  const title = roomTitle(room);
  return (
    <div className="group flex gap-3.5 rounded-2xl border border-border/80 bg-card p-4 shadow-card-ambient transition-colors hover:border-primary/40">
      <button
        type="button"
        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => handlers.onView(room)}
        aria-label={`View ${title}`}
      >
        <BedDouble className="h-6 w-6" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1 space-y-2">
        <button
          type="button"
          className="block max-w-full truncate text-left font-semibold text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline"
          onClick={() => handlers.onView(room)}
          title={roomLocation(room) || title}
        >
          {title}
        </button>
        <OccupancyBar room={room} />
        <div className="flex items-center justify-between gap-2">
          <RoomStatusPill status={room.status} />
          <div className="flex items-center gap-1">
            <span
              className="flex items-center gap-1 text-sm tabular-nums text-muted-foreground"
              title={`${room.counts.occupied} ${room.counts.occupied === 1 ? "bed" : "beds"} held by an allocation`}
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span className="font-medium text-foreground">{room.counts.occupied}</span>
            </span>
            <RoomActionsMenu room={room} handlers={handlers} />
          </div>
        </div>
      </div>
    </div>
  );
}

const titleCase = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, " ");

export function RoomsTable({
  rooms,
  handlers,
}: {
  rooms: AllocationRoom[];
  handlers: RoomActionHandlers;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-card-ambient">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Room</TableHead>
            <TableHead className="hidden md:table-cell">Block / floor</TableHead>
            <TableHead className="hidden lg:table-cell">Type</TableHead>
            <TableHead className="min-w-40">Occupancy</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden sm:table-cell text-right">Occupants</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rooms.map((room) => (
            <TableRow key={room.id}>
              <TableCell>
                <button
                  type="button"
                  className="flex items-center gap-2.5 text-left font-medium text-foreground hover:text-primary"
                  onClick={() => handlers.onView(room)}
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <BedDouble className="h-4 w-4" aria-hidden="true" />
                  </span>
                  {roomTitle(room)}
                </button>
              </TableCell>
              <TableCell className="hidden text-muted-foreground md:table-cell">
                {roomLocation(room) || "—"}
              </TableCell>
              <TableCell className="hidden text-muted-foreground lg:table-cell">
                {titleCase(room.roomType)}
              </TableCell>
              <TableCell>
                <OccupancyBar room={room} className="max-w-56" />
              </TableCell>
              <TableCell>
                <RoomStatusPill status={room.status} />
              </TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">
                <span className="inline-flex items-center gap-1">
                  <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  {room.counts.occupied}
                </span>
              </TableCell>
              <TableCell>
                <RoomActionsMenu room={room} handlers={handlers} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
