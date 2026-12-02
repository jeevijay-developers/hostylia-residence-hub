import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Ban,
  CalendarClock,
  Clock,
  QrCode,
  ScanLine,
  ShieldCheck,
  TimerOff,
  type LucideIcon,
} from "lucide-react";

import { IconTile } from "@/components/student/ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Json } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { formatClockTime } from "./gate-pass-status";
import { MY_PASSES_LIMIT } from "./queries";

/** fn_check_gatepass_curfew falls back to 21:00 when the property has no curfew_time. */
const DEFAULT_CURFEW = "21:00";

function readCurfewTime(settings: Json | null | undefined): string | null {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return null;
  const v = settings.curfew_time;
  return typeof v === "string" && v ? v : null;
}

/** The student's property curfew (properties.settings.curfew_time; RLS properties_select_student). */
function usePropertyCurfew(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["gate-pass-rules-curfew", studentId],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data: student, error: sErr } = await supabase
        .from("students")
        .select("property_id")
        .eq("id", studentId)
        .maybeSingle();
      if (sErr) throw new Error(sErr.message);
      if (!student?.property_id) return { curfew: null, isDefault: true };
      const { data: property, error: pErr } = await supabase
        .from("properties")
        .select("settings")
        .eq("id", student.property_id)
        .maybeSingle();
      if (pErr) throw new Error(pErr.message);
      const stored = readCurfewTime(property?.settings);
      const formatted = stored ? formatClockTime(stored) : null;
      return formatted
        ? { curfew: formatted, isDefault: false }
        : { curfew: formatClockTime(DEFAULT_CURFEW), isDefault: true };
    },
  });
}

export interface GatePassRulesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studentId: string;
}

/**
 * Gate-pass rules, limited to what the system actually enforces: warden-only
 * approval (20261127090000), QR issued on the details page and rotated on each
 * issue (reissueGatePassQrToken), exit/entry scan checks (scanGatePass), late
 * marking (fn_check_gatepass_curfew), auto-expiry of unused approved passes and
 * student cancellation (gp_student_cancel + guard trigger).
 */
export function GatePassRulesSheet({ open, onOpenChange, studentId }: GatePassRulesSheetProps) {
  const isMobile = useIsMobile();
  const curfewQ = usePropertyCurfew(studentId, open);

  let curfewText: ReactNode;
  if (curfewQ.isLoading) {
    curfewText = (
      <span
        role="status"
        aria-label="Loading curfew time"
        className="inline-block h-4 w-16 animate-pulse rounded-md bg-primary/10 align-middle"
      />
    );
  } else if (curfewQ.data?.curfew) {
    curfewText = (
      <strong className="font-semibold text-foreground">
        {curfewQ.data.curfew}
        {curfewQ.data.isDefault ? " (default)" : ""}
      </strong>
    );
  } else {
    curfewText = "your hostel's curfew time";
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-5 overflow-y-auto",
          isMobile ? "max-h-[88dvh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="text-left">
          <SheetTitle>Gate Pass Rules</SheetTitle>
          <SheetDescription>How gate passes work at your hostel.</SheetDescription>
        </SheetHeader>

        <ul className="space-y-4">
          <Rule icon={ShieldCheck} title="Warden approval">
            Every request goes to the warden for approval. Expected back must be later than the
            going-out time.
          </Rule>
          <Rule icon={QrCode} title="QR only after approval">
            The QR appears on the pass details page once the pass is approved. Opening the pass
            issues a fresh QR, and any QR shown earlier (another device or a screenshot) stops
            working.
          </Rule>
          <Rule icon={ScanLine} title="Scan out and in">
            Scan the QR at the gate when you leave and again when you return. It can't be used to
            leave after your expected back time.
          </Rule>
          <Rule icon={Clock} title="Late return">
            Coming back after your expected back time, or after the hostel curfew of {curfewText},
            is recorded as a late entry and the warden is notified. Linked parents may also be
            notified when you leave and return.
          </Rule>
          <Rule icon={TimerOff} title="Unused passes expire">
            An approved pass that isn't used to leave before its expected back time expires
            automatically.
          </Rule>
          <Rule icon={Ban} title="Cancelling">
            You can cancel a request while it is pending or approved, before you leave. Once you
            have been scanned out it can't be cancelled.
          </Rule>
          <Rule icon={CalendarClock} title="Your history">
            The Gate Pass page lists your {MY_PASSES_LIMIT} most recent requests.
          </Rule>
        </ul>
      </SheetContent>
    </Sheet>
  );
}

function Rule({ icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <IconTile icon={icon} tone="primary" size="sm" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="mt-0.5 text-sm text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}
