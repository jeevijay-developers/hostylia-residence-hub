import type { ReactNode } from "react";
import {
  AlarmClock,
  CalendarDays,
  CircleAlert,
  Clock,
  EyeOff,
  FileText,
  LayoutGrid,
  MapPin,
  SignalMedium,
  type LucideIcon,
} from "lucide-react";

import { TonePill, softCardClasses } from "@/components/student/ui";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { formatLongDateTime } from "../complaint-format";
import { complaintPriorityMeta } from "../complaint-priority";
import { isActiveComplaint } from "../complaint-status";
import { useComplaintBedCode } from "./queries";

type InfoComplaint = Pick<
  ComplaintWithRelations,
  | "status"
  | "priority"
  | "category_name"
  | "block_name"
  | "room_number"
  | "bed_id"
  | "created_at"
  | "sla_due_at"
  | "sla_breached_at"
  | "description"
  | "is_anonymous"
>;

/** "Block A · Room 101 · Bed B1" from whatever parts the student is allowed to see. */
function locationLabel(c: InfoComplaint, bedCode: string | null): string | null {
  const block = c.block_name?.trim();
  const room = c.room_number?.trim();
  const parts = [
    block ? (/^block\b/i.test(block) ? block : `Block ${block}`) : null,
    room ? (/^room\b/i.test(room) ? room : `Room ${room}`) : null,
    bedCode ? (/^bed\b/i.test(bedCode) ? bedCode : `Bed ${bedCode}`) : null,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(" · ") : null;
}

export function ComplaintInfoCard({ complaint }: { complaint: InfoComplaint }) {
  const bedQ = useComplaintBedCode(complaint.bed_id);
  const priority = complaintPriorityMeta(complaint.priority);
  const location = locationLabel(complaint, bedQ.data ?? null);
  const isActive = isActiveComplaint(complaint);
  const dueAt = new Date(complaint.sla_due_at).getTime();
  const isOverdue =
    isActive && (!!complaint.sla_breached_at || (!Number.isNaN(dueAt) && dueAt < Date.now()));

  return (
    <section aria-labelledby="complaint-info-heading" className={cn(softCardClasses, "p-5 sm:p-6")}>
      <h2
        id="complaint-info-heading"
        className="font-display text-lg font-bold tracking-tight text-foreground"
      >
        Complaint Details
      </h2>
      <dl className="mt-2 divide-y divide-border">
        <InfoRow icon={LayoutGrid} label="Category">
          {complaint.category_name?.trim() || (
            <span className="text-muted-foreground">Not set</span>
          )}
        </InfoRow>
        <InfoRow icon={SignalMedium} label="Priority">
          <TonePill tone={priority.tone} icon={priority.icon} size="md">
            {priority.label}
          </TonePill>
        </InfoRow>
        {location ? (
          <InfoRow icon={MapPin} label="Location">
            {location}
          </InfoRow>
        ) : null}
        <InfoRow icon={CalendarDays} label="Reported On">
          {formatLongDateTime(complaint.created_at)}
        </InfoRow>
        {isActive ? (
          <InfoRow icon={AlarmClock} label="Resolve By">
            <span className="flex flex-wrap items-center gap-2">
              <span>{formatLongDateTime(complaint.sla_due_at)}</span>
              {isOverdue ? (
                <TonePill tone="danger" icon={CircleAlert}>
                  Overdue
                </TonePill>
              ) : (
                <TonePill tone="info" icon={Clock}>
                  On track
                </TonePill>
              )}
            </span>
          </InfoRow>
        ) : null}
        <InfoRow icon={FileText} label="Description">
          <span className="whitespace-pre-line font-normal">
            {complaint.description?.trim() || (
              <span className="text-muted-foreground">No description</span>
            )}
          </span>
        </InfoRow>
        {complaint.is_anonymous ? (
          <InfoRow icon={EyeOff} label="Anonymous">
            <span className="font-normal">Yes, your name is not shown with this complaint</span>
          </InfoRow>
        ) : null}
      </dl>
    </section>
  );
}

function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[auto_minmax(0,6.5rem)_minmax(0,1fr)] items-start gap-x-3 py-3 sm:grid-cols-[auto_10rem_minmax(0,1fr)]">
      <Icon className="mt-0.5 h-5 w-5 text-primary" aria-hidden="true" />
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium text-foreground tabular-nums">{children}</dd>
    </div>
  );
}
