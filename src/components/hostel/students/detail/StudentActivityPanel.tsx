import {
  BedDouble,
  Bell,
  CircleCheck,
  DoorOpen,
  FileText,
  History,
  KeyRound,
  MessageSquareWarning,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import {
  stayLocation,
  type StudentAllocationRow,
  type StudentComplaintRow,
  type StudentDetailRow,
  type StudentInvoiceRow,
  type StudentPaymentRow,
} from "@/lib/student-detail";
import { formatRupees } from "@/lib/student-placement";
import { cn, toneClasses, type SemanticTone } from "@/lib/utils";

import { DetailEmpty } from "./StudentDetailUi";

const MAX_EVENTS = 15;

interface TimelineEvent {
  key: string;
  at: string;
  /** Date-only events (no time of day) show just the date. */
  isDateOnly: boolean;
  icon: LucideIcon;
  tone: SemanticTone;
  title: string;
  detail: string | null;
}

function buildEvents({
  student,
  allocations,
  invoices,
  payments,
  complaints,
}: {
  student: StudentDetailRow;
  allocations: StudentAllocationRow[];
  invoices: StudentInvoiceRow[];
  payments: StudentPaymentRow[];
  complaints: StudentComplaintRow[];
}): TimelineEvent[] {
  const events: TimelineEvent[] = [
    {
      key: "admitted",
      at: student.created_at,
      isDateOnly: false,
      icon: UserPlus,
      tone: "info",
      title: "Admission record created",
      detail: `Admission ID ${student.admission_number}`,
    },
  ];
  for (const a of allocations) {
    const place = stayLocation(a.bed);
    events.push({
      key: `alloc-${a.id}`,
      at: a.created_at,
      isDateOnly: false,
      icon: BedDouble,
      tone: "info",
      title: "Bed assigned",
      detail: place,
    });
    if (a.activated_at) {
      events.push({
        key: `in-${a.id}`,
        at: a.activated_at,
        isDateOnly: false,
        icon: KeyRound,
        tone: "success",
        title: "Moved in — stay active",
        detail: place,
      });
    }
    if (a.notice_given_at) {
      events.push({
        key: `notice-${a.id}`,
        at: a.notice_given_at,
        isDateOnly: false,
        icon: Bell,
        tone: "warning",
        title: "Move-out notice given",
        detail: a.requested_move_out_date
          ? `Moving out ${formatIstDate(a.requested_move_out_date)}`
          : null,
      });
    }
    if (a.closed_at) {
      events.push({
        key: `out-${a.id}`,
        at: a.closed_at,
        isDateOnly: false,
        icon: DoorOpen,
        tone: "muted",
        title: "Moved out",
        detail: place,
      });
    }
  }
  for (const i of invoices) {
    if (i.status === "VOID") continue;
    events.push({
      key: `inv-${i.id}`,
      at: i.issue_date,
      isDateOnly: true,
      icon: FileText,
      tone: "primary",
      title: `Invoice ${i.invoice_number} issued`,
      detail: `${formatRupees(i.total_paise)} · due ${formatIstDate(i.due_date)}`,
    });
  }
  for (const p of payments) {
    if (p.status !== "CAPTURED") continue;
    events.push({
      key: `pay-${p.id}`,
      at: p.paid_at ?? p.created_at,
      isDateOnly: false,
      icon: Wallet,
      tone: "success",
      title: `Payment received`,
      detail: `${formatRupees(p.amount_paise)} · ${p.payment_number}`,
    });
  }
  for (const c of complaints) {
    events.push({
      key: `cmp-${c.id}`,
      at: c.created_at,
      isDateOnly: false,
      icon: MessageSquareWarning,
      tone: "warning",
      title: `Complaint raised`,
      detail: c.title,
    });
    if (c.resolved_at) {
      events.push({
        key: `cmp-res-${c.id}`,
        at: c.resolved_at,
        isDateOnly: false,
        icon: CircleCheck,
        tone: "success",
        title: "Complaint resolved",
        detail: c.title,
      });
    }
  }
  return events
    .filter((e) => !Number.isNaN(new Date(e.at).getTime()))
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, MAX_EVENTS);
}

/**
 * The student's recent activity, rebuilt from their own records (audit logs
 * are not readable from the browser): admission, stays, and — when the
 * caller can read them — invoices, payments and complaints.
 */
export function StudentActivityPanel({
  student,
  allocations,
  invoices,
  payments,
  complaints,
  isLoading,
}: {
  student: StudentDetailRow;
  allocations: StudentAllocationRow[];
  invoices: StudentInvoiceRow[];
  payments: StudentPaymentRow[];
  complaints: StudentComplaintRow[];
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading activity">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  const events = buildEvents({ student, allocations, invoices, payments, complaints });
  if (events.length === 0) {
    return <DetailEmpty icon={History} title="No activity yet" />;
  }

  return (
    <ol className="relative space-y-4 pl-1">
      {events.map((e, idx) => {
        const Icon = e.icon;
        return (
          <li key={e.key} className="relative flex gap-3">
            {idx < events.length - 1 ? (
              <span
                className="absolute left-4 top-9 h-[calc(100%-1.25rem)] w-px bg-border"
                aria-hidden="true"
              />
            ) : null}
            <span
              className={cn(
                "relative grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-card",
                toneClasses[e.tone],
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="text-sm font-medium text-foreground">{e.title}</p>
              <p className="line-clamp-2 text-xs text-muted-foreground">
                {[e.isDateOnly ? formatIstDate(e.at) : formatIstDateTime(e.at), e.detail]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
