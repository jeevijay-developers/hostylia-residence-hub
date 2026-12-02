import { useQuery } from "@tanstack/react-query";
import {
  Bed,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  DoorOpen,
  IndianRupee,
  Utensils,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { gatePassStatusMeta } from "@/components/student/gate-pass/gate-pass-status";
import { StatTile, toneTextClasses, type StudentTone } from "@/components/student/ui";
import { supabase } from "@/integrations/supabase/client";
import { formatInr } from "@/lib/finance";
import { localDateInTimezone, usePropertyTimezone } from "@/lib/ops";
import { cn } from "@/lib/utils";

/** Icon + text value for a status, so it is never conveyed by colour alone. */
function StatusValue({
  icon: Icon,
  tone,
  children,
}: {
  icon: LucideIcon;
  tone: StudentTone;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      <Icon className={cn("h-5 w-5 shrink-0", toneTextClasses[tone])} aria-hidden="true" />
      <span className="truncate">{children}</span>
    </span>
  );
}

// ─── Room / Bed ────────────────────────────────────────────────────────────

export function RoomBedTile({
  roomNumber,
  bedCode,
  isLoading,
  isError,
  onRetry,
  action,
}: {
  roomNumber: string | null;
  bedCode: string | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  action?: ReactNode;
}) {
  const hasBed = bedCode !== null;
  return (
    <StatTile
      icon={Bed}
      tone="primary"
      label="Room / Bed"
      value={hasBed ? `${roomNumber ?? "—"} / ${bedCode}` : "—"}
      caption={hasBed ? "Your allocation" : "Not allocated yet"}
      captionTone={hasBed ? "primary" : "muted"}
      captionIcon={hasBed ? undefined : CircleDashed}
      isLoading={isLoading}
      isError={isError}
      onRetry={onRetry}
      action={action}
      className="h-full"
    />
  );
}

// ─── Fees due ──────────────────────────────────────────────────────────────

/**
 * Rupee amount for the tile: paise are dropped only when they are zero (so no
 * digits are ever hidden), and the value wraps instead of truncating — a money
 * amount must never be cut off with an ellipsis. The exact figure is also in
 * the title.
 */
function MoneyValue({ paise }: { paise: number }) {
  const exact = formatInr(paise);
  const display =
    paise % 100 === 0
      ? new Intl.NumberFormat("en-IN", {
          style: "currency",
          currency: "INR",
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(paise / 100)
      : exact;
  return (
    <span
      title={exact}
      className="block whitespace-normal break-words text-lg tabular-nums sm:text-xl"
    >
      {display}
    </span>
  );
}

// Same select shape/key as StudentFeesList so this stays consistent with
// /student/fees and shares its cache entry.
export function FeesDueTile({ studentId }: { studentId: string }) {
  const q = useQuery({
    queryKey: ["student-invoices", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select("id, invoice_number, due_date, status, total_paise, balance_paise")
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("issue_date", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  const outstanding = (q.data ?? []).filter((i) => i.balance_paise > 0 && i.status !== "VOID");
  const totalOutstanding = outstanding.reduce((sum, i) => sum + i.balance_paise, 0);
  const hasDues = totalOutstanding > 0;

  return (
    <StatTile
      icon={IndianRupee}
      tone="warning"
      label="Fees due"
      value={<MoneyValue paise={totalOutstanding} />}
      caption={hasDues ? "Outstanding" : "No dues"}
      captionTone={hasDues ? "warning" : "success"}
      captionIcon={hasDues ? CircleAlert : CircleCheck}
      to="/student/fees"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}

// ─── Gate pass ─────────────────────────────────────────────────────────────

// Status vocabulary (label/tone/icon) is shared with the Gate Pass list and
// details screens via gatePassStatusMeta, so a pass looks the same everywhere.

// Same select shape/key as /student/gate-pass so this shares its cache entry.
export function GatePassTile({ studentId }: { studentId: string }) {
  const q = useQuery({
    queryKey: ["my-passes", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_passes")
        .select("*")
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  const latest = (q.data ?? [])[0] ?? null;
  const meta = latest ? gatePassStatusMeta(latest.status) : null;

  return (
    <StatTile
      icon={DoorOpen}
      tone="violet"
      label="Gate pass"
      value={
        meta ? (
          <StatusValue icon={meta.pillIcon} tone={meta.tone}>
            {meta.label}
          </StatusValue>
        ) : (
          "None yet"
        )
      }
      caption={meta ? "Latest status" : "No requests yet"}
      captionTone={meta ? "violet" : "muted"}
      to="/student/gate-pass"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}

// ─── Today's mess ──────────────────────────────────────────────────────────

// Same select shape, key and "today" (the property's local date, via its
// timezone) as /student/mess, so both screens agree and share a cache entry.
export function TodaysMessTile({ propertyId }: { propertyId: string | null }) {
  const tzQ = usePropertyTimezone(propertyId);
  // Wait for the timezone so a non-IST property never flashes another day's
  // count; if it fails, localDateInTimezone falls back to Asia/Kolkata (the
  // properties.timezone default), exactly as /student/mess does.
  const tzLoading = tzQ.isLoading;
  const today = localDateInTimezone(tzQ.data);
  const q = useQuery({
    queryKey: ["student-mess-menus", propertyId, today],
    enabled: !!propertyId && !tzLoading,
    queryFn: async () => {
      if (!propertyId) return [];
      const { data, error } = await supabase
        .from("mess_menus")
        .select("*, mess_menu_items(*)")
        .eq("property_id", propertyId)
        .eq("menu_date", today)
        .eq("status", "PUBLISHED")
        .order("meal");
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  const count = (q.data ?? []).length;
  const hasProperty = !!propertyId;

  return (
    <StatTile
      icon={Utensils}
      tone="success"
      label="Today's mess"
      value={hasProperty ? `${count} meal${count === 1 ? "" : "s"}` : "—"}
      caption={
        !hasProperty ? "No hostel linked" : count === 0 ? "No menu published" : "Meals published"
      }
      captionTone={hasProperty && count > 0 ? "success" : "muted"}
      captionIcon={hasProperty && count > 0 ? CircleCheck : CircleMinus}
      to="/student/mess"
      isLoading={tzLoading || q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}
