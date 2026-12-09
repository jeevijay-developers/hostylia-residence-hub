import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarCheck,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  DoorOpen,
  IndianRupee,
  MessageSquareWarning,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { currentMonthIst } from "@/components/parent/attendance/attendance-format";
import { useAttendanceMonthSummary } from "@/components/parent/attendance/queries";
import { useParentGatePasses } from "@/components/parent/gate-pass/queries";
import { gatePassStatusMeta } from "@/components/student/gate-pass/gate-pass-status";
import { isActiveComplaint } from "@/components/student/complaints/complaint-status";
import { StatTile, toneTextClasses, type StudentTone } from "@/components/student/ui";
import { supabase } from "@/integrations/supabase/client";
import { useComplaints } from "@/lib/complaint";
import { formatInr } from "@/lib/finance";
import type { ParentChild } from "@/lib/parent";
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
    // Wraps instead of truncating (like MoneyValue): the friendly status text is
    // the non-colour signal, so it must never be cut to "Complet…" at 360px.
    <span className="flex max-w-full items-center gap-1.5 whitespace-normal text-lg sm:text-xl">
      <Icon className={cn("h-5 w-5 shrink-0", toneTextClasses[tone])} aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

/**
 * Columns by visible tile count. Phones: two columns, an odd last tile spans
 * the row. Desktop (the tiles sit in the two-thirds column beside the child
 * card): three tiles go three across, otherwise 2x2; rows share the height so
 * the grid lines up with the child card next to it.
 */
const TILE_GRID_CLASSES: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1",
  4: "grid-cols-2",
};

/**
 * Home stat tiles for the selected child. Each tile is mounted only when its
 * guardian flag is on (so its query never runs otherwise); hidden tiles leave
 * no hole. Renders nothing when every flag is off.
 */
export function ParentHomeStatTiles({ child }: { child: ParentChild }) {
  const { t } = useTranslation();
  const tiles: Array<{ key: string; node: ReactNode }> = [];
  if (child.can_view_attendance) {
    tiles.push({ key: "attendance", node: <AttendanceTile studentId={child.student_id} /> });
  }
  if (child.can_view_finance) {
    tiles.push({ key: "fees", node: <FeesDueTile studentId={child.student_id} /> });
  }
  if (child.can_view_gate_events) {
    tiles.push({ key: "gate", node: <GatePassTile studentId={child.student_id} /> });
  }
  if (child.can_view_complaints) {
    tiles.push({ key: "complaints", node: <ComplaintsTile studentId={child.student_id} /> });
  }
  if (tiles.length === 0) return null;

  return (
    <ul
      className={cn(
        "grid gap-3 sm:gap-4 lg:h-full lg:auto-rows-fr",
        TILE_GRID_CLASSES[tiles.length],
      )}
      aria-label={t("parent.home.statsLabel")}
    >
      {tiles.map((tile) => (
        <li key={tile.key}>{tile.node}</li>
      ))}
    </ul>
  );
}

// ─── Attendance this month ─────────────────────────────────────────────────

// Same view/hook (and cache entry) as the parent Attendance screen's hero.
function AttendanceTile({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useAttendanceMonthSummary(studentId, currentMonthIst());
  const s = q.data ?? null;
  const pct = s?.attendancePct ?? null;
  const hasMarks = !!s && s.markedDays > 0;

  let caption: string;
  let captionTone: StudentTone;
  let captionIcon: LucideIcon;
  if (!hasMarks || !s) {
    caption = t("parent.home.tiles.attendanceNone");
    captionTone = "muted";
    captionIcon = CircleDashed;
  } else if (s.absentDays > 0) {
    caption = t("parent.home.tiles.attendanceAbsent", { count: s.absentDays });
    captionTone = "warning";
    captionIcon = CircleAlert;
  } else {
    caption = t("parent.home.tiles.attendanceNoAbsence");
    captionTone = "success";
    captionIcon = CircleCheck;
  }

  return (
    <StatTile
      icon={CalendarCheck}
      tone="success"
      label={t("parent.home.tiles.attendance")}
      value={pct === null ? "—" : `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`}
      caption={caption}
      captionTone={captionTone}
      captionIcon={captionIcon}
      to="/parent/attendance"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}

// ─── Fees due ──────────────────────────────────────────────────────────────

/**
 * Rupee amount: paise dropped only when zero, wraps instead of truncating (a
 * money amount is never cut off); the exact figure is in the title.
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

// Same query, statuses and key as the previous Home ChildSnapshotCard, so the
// outstanding figure is computed exactly as before.
function FeesDueTile({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ["student-dues", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select("balance_paise")
        .eq("student_id", studentId)
        .in("status", ["ISSUED", "PARTIALLY_PAID", "OVERDUE", "PARTIALLY_REFUNDED"])
        .is("deleted_at", null);
      if (error) throw new Error(error.message);
      return (data ?? []).reduce((s, i) => s + (i.balance_paise ?? 0), 0);
    },
  });
  const outstanding = q.data ?? 0;
  const hasDues = outstanding > 0;

  return (
    <StatTile
      icon={IndianRupee}
      tone="warning"
      label={t("parent.home.tiles.fees")}
      value={<MoneyValue paise={outstanding} />}
      caption={hasDues ? t("parent.home.tiles.feesOutstanding") : t("parent.home.tiles.feesClear")}
      captionTone={hasDues ? "warning" : "success"}
      captionIcon={hasDues ? CircleAlert : CircleCheck}
      to="/parent/payments"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}

// ─── Gate pass ─────────────────────────────────────────────────────────────

const GATE_PASS_LABEL_KEYS: Record<string, string> = {
  DRAFT: "parent.home.gatePassStatus.draft",
  PENDING_WARDEN: "parent.home.gatePassStatus.pending",
  PENDING_PARENT: "parent.home.gatePassStatus.pending",
  APPROVED: "parent.home.gatePassStatus.approved",
  ACTIVE: "parent.home.gatePassStatus.out",
  COMPLETED: "parent.home.gatePassStatus.completed",
  REJECTED: "parent.home.gatePassStatus.rejected",
  EXPIRED: "parent.home.gatePassStatus.expired",
  CANCELLED: "parent.home.gatePassStatus.cancelled",
};

// Same hook (select shape, limit and key) as the parent Gate Pass screen, so
// both share one fully-shaped cache entry.
function GatePassTile({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useParentGatePasses(studentId);

  const latest = (q.data ?? [])[0] ?? null;
  const meta = latest ? gatePassStatusMeta(latest.status) : null;
  const labelKey = latest ? GATE_PASS_LABEL_KEYS[latest.status] : undefined;
  const label = meta ? (labelKey ? t(labelKey) : meta.label) : null;

  return (
    <StatTile
      icon={DoorOpen}
      tone="violet"
      label={t("parent.home.tiles.gatePass")}
      value={
        meta && label ? (
          <StatusValue icon={meta.pillIcon} tone={meta.tone}>
            {label}
          </StatusValue>
        ) : (
          t("parent.home.tiles.gatePassNone")
        )
      }
      caption={
        meta ? t("parent.home.tiles.gatePassLatest") : t("parent.home.tiles.gatePassNoRequests")
      }
      captionTone={meta ? "violet" : "muted"}
      to="/parent/gate-pass"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}

// ─── Complaints ────────────────────────────────────────────────────────────

// Same hook/key as the parent Complaints screen (v_complaints_feed, RLS-gated
// on the guardian link + can_view_complaints).
function ComplaintsTile({ studentId }: { studentId: string }) {
  const { t } = useTranslation();
  const q = useComplaints({ studentId });
  const openCount = (q.data ?? []).filter(isActiveComplaint).length;
  const hasOpen = openCount > 0;

  return (
    <StatTile
      icon={MessageSquareWarning}
      tone="info"
      label={t("parent.home.tiles.complaints")}
      value={t("parent.home.tiles.complaintsOpen", { count: openCount })}
      caption={
        hasOpen ? t("parent.home.tiles.complaintsActive") : t("parent.home.tiles.complaintsClear")
      }
      captionTone={hasOpen ? "warning" : "success"}
      captionIcon={hasOpen ? Clock : CircleCheck}
      to="/parent/complaints"
      isLoading={q.isLoading}
      isError={q.isError}
      onRetry={() => void q.refetch()}
      className="h-full"
    />
  );
}
