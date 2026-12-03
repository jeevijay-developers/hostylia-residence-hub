import {
  CalendarClock,
  ClipboardList,
  LogIn,
  LogOut,
  Phone,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { TonePill } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatGateLongDateTime,
  roomOf,
  visitorStatusMeta,
  type VisitorWithRelations,
} from "./gate-format";

/**
 * One visitor's details, with Check IN (not yet in / out) or Check OUT (inside)
 * when the staff member may record visitor movements.
 */
export function VisitorDetailsDialog({
  visitor,
  canCheck,
  isPending,
  onCheck,
  onOpenChange,
}: {
  visitor: VisitorWithRelations;
  /** Check IN / OUT needs Visitors edit (+ gate events) — view alone only shows the details. */
  canCheck: boolean;
  isPending: boolean;
  /** Records the movement (checkVisitor); the dialog closes right after, as before. */
  onCheck: (direction: "IN" | "OUT") => void;
  onOpenChange: (open: boolean) => void;
}) {
  const room = roomOf(visitor.students?.allocations);
  const status = visitorStatusMeta(visitor.status);
  const canCheckIn =
    canCheck && visitor.status !== "CHECKED_IN" && visitor.status !== "CHECKED_OUT";
  const canCheckOut = canCheck && visitor.status === "CHECKED_IN";

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader className="space-y-2 text-left">
          <DialogTitle>{visitor.name}</DialogTitle>
          <DialogDescription asChild>
            <div>
              <TonePill tone={status.tone} icon={status.icon}>
                {status.label}
              </TonePill>
            </div>
          </DialogDescription>
        </DialogHeader>
        <dl className="space-y-2.5 rounded-xl border border-border/70 p-3 text-sm">
          <DetailRow icon={Phone} label="Phone" value={visitor.phone} />
          <DetailRow
            icon={UserRound}
            label="Host"
            value={`${visitor.students?.full_name ?? "—"}${room ? ` · Room ${room}` : ""}`}
          />
          <DetailRow icon={ClipboardList} label="Purpose" value={visitor.purpose} />
          {visitor.expected_at ? (
            <DetailRow
              icon={CalendarClock}
              label="Expected"
              value={formatGateLongDateTime(visitor.expected_at)}
            />
          ) : null}
          {visitor.checked_in_at ? (
            <DetailRow
              icon={LogIn}
              label="Checked in"
              value={formatGateLongDateTime(visitor.checked_in_at)}
            />
          ) : null}
          {visitor.checked_out_at ? (
            <DetailRow
              icon={LogOut}
              label="Checked out"
              value={formatGateLongDateTime(visitor.checked_out_at)}
            />
          ) : null}
        </dl>
        {canCheckIn ? (
          <Button
            className="h-11 w-full rounded-xl"
            disabled={isPending}
            onClick={() => {
              onCheck("IN");
              onOpenChange(false);
            }}
          >
            <LogIn className="h-4 w-4" aria-hidden="true" /> Check IN
          </Button>
        ) : null}
        {canCheckOut ? (
          <Button
            className="h-11 w-full rounded-xl"
            variant="outline"
            disabled={isPending}
            onClick={() => {
              onCheck("OUT");
              onOpenChange(false);
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" /> Check OUT
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DetailRow({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="break-words text-foreground">{value}</dd>
      </div>
    </div>
  );
}
