import { Link } from "@tanstack/react-router";
import {
  BedSingle,
  CalendarClock,
  FileSignature,
  Lock,
  ReceiptIndianRupee,
  ShieldCheck,
  UserCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { feePlansLink, type AllocationArea } from "@/lib/allocation-access";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Read-only summary of the allocation rules the system actually enforces (database
 * constraints/triggers, the allocate & swap functions and the Allocate dialog's own
 * defaults). There is no settings table for these, so nothing here is editable.
 */
const RULES: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: UserCheck,
    title: "One open allocation per student",
    body: "A student holds at most one bed at a time (pending, active, on notice or in move-out inspection). Picking a student who already has one offers Swap, which keeps their agreement, invoices and payments.",
  },
  {
    icon: BedSingle,
    title: "One open allocation per bed",
    body: "A bed can be held by only one allocation and must be vacant to be allotted. A bed is marked occupied only by the allocation workflow — never by hand.",
  },
  {
    icon: Wrench,
    title: "Maintenance and blocked beds can't be allocated",
    body: "Return a bed to vacant first. A bed that is held by an allocation can't be put under maintenance or blocked until the student moves out or is swapped.",
  },
  {
    icon: ReceiptIndianRupee,
    title: "A fee plan is required",
    body: "Every allocation needs an active fee plan of this property, so monthly invoices and the move-in invoice can be generated. Rent and deposit are copied from the plan (or the room's base rent) and can be adjusted.",
  },
  {
    icon: FileSignature,
    title: "Agreement, then first payment, activates the stay",
    body: "A new allocation starts as Pending agreement. Once the student signs, it moves to Pending payment, and the confirmed first payment makes it Active. The bed is held from the moment it is allocated.",
  },
  {
    icon: CalendarClock,
    title: "Notice period 30 days, billing on day 1",
    body: "Allocations made here use a 30-day notice period and bill on day 1 of each month.",
  },
  {
    icon: Lock,
    title: "Lock-in, when set",
    body: "If an allocation has a lock-in date, the earliest move-out date is the later of the lock-in date and the end of the notice period.",
  },
  {
    icon: ShieldCheck,
    title: "Same property only",
    body: "Student, bed, room and allocation must belong to the same property; swaps can only move a student to another vacant bed of the same property.",
  },
];

export function AllocationRulesDialog({
  open,
  onOpenChange,
  area,
  canViewFeePlans,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  area: AllocationArea;
  /** Shows the "Manage fee plans" link (fee_plans_view for a Warden). */
  canViewFeePlans: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Allocation rules</DialogTitle>
          <DialogDescription>
            How allocation works in Hostylia. These rules are built in and apply to every property.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          {RULES.map((rule) => (
            <li
              key={rule.title}
              className="flex gap-3 rounded-xl border border-border/80 bg-card p-3"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <rule.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{rule.title}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{rule.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {canViewFeePlans ? (
            <Button asChild variant="outline">
              <Link {...feePlansLink(area)}>
                <ReceiptIndianRupee className="h-4 w-4" />{" "}
                {area === "admin" ? "Manage fee plans" : "View fee plans"}
              </Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
