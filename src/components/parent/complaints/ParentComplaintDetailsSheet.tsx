import { useRef } from "react";
import {
  AlertTriangle,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  DoorClosed,
  Hash,
  Star,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { categoryVisual } from "@/components/student/complaints/complaint-category";
import {
  complaintReference,
  formatLongDateTime,
} from "@/components/student/complaints/complaint-format";
import { DataStrip, type DataCellProps } from "@/components/student/profile/ProfileSectionCard";
import { HeroBanner, TonePill } from "@/components/student/ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ComplaintWithRelations } from "@/lib/complaint";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { parentComplaintPriority, parentComplaintStatus } from "./complaint-labels";

/**
 * Read-only complaint details (bottom sheet on phones, side sheet on wider
 * screens). Shows only fields already loaded by the list query
 * (`v_complaints_feed`, RLS-gated on the guardian link + can_view_complaints);
 * room / block are shown only when `can_view_room_allocation` is on.
 * Parents have no conversation access, so there is no thread here.
 */
export function ParentComplaintDetailsSheet({
  complaint,
  child,
  onOpenChange,
  onCloseAutoFocus,
}: {
  /** The complaint to show; null keeps the sheet closed. */
  complaint: ComplaintWithRelations | null;
  child: ParentChild;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const isMobile = useIsMobile();
  const { t } = useTranslation();
  // Keep showing the last complaint while the sheet animates closed.
  const lastShown = useRef<ComplaintWithRelations | null>(null);
  if (complaint) lastShown.current = complaint;
  const shown = complaint ?? lastShown.current;

  return (
    <Sheet open={complaint !== null} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-0 p-0",
          "[&>button]:right-3 [&>button]:top-3 [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-full",
          isMobile ? "max-h-[90vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {shown ? (
          <DetailsBody complaint={shown} child={child} />
        ) : (
          <SheetHeader className="sr-only">
            <SheetTitle>{t("parent.complaints.detailsTitle")}</SheetTitle>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailsBody({
  complaint,
  child,
}: {
  complaint: ComplaintWithRelations;
  child: ParentChild;
}) {
  const { t } = useTranslation();
  const status = parentComplaintStatus(t, complaint.status);
  const priority = parentComplaintPriority(t, complaint.priority);
  const category = categoryVisual(complaint.category_name);
  const sla = slaLine(t, complaint);

  const room =
    child.can_view_room_allocation && (complaint.room_number || complaint.block_name)
      ? [
          complaint.block_name,
          complaint.room_number ? `${t("parent.childHeader.room")} ${complaint.room_number}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  const cells: DataCellProps[] = [
    { icon: Hash, label: t("parent.complaints.numberLabel"), value: complaintReference(complaint) },
    {
      icon: category.icon,
      label: t("parent.complaints.categoryLabel"),
      value: complaint.category_name ?? t("parent.complaints.uncategorised"),
    },
    {
      icon: priority.icon,
      label: t("parent.complaints.priorityLabel"),
      value: (
        <TonePill tone={priority.tone} icon={priority.icon}>
          {priority.label}
        </TonePill>
      ),
    },
    {
      icon: Calendar,
      label: t("parent.complaints.raisedLabel"),
      value: formatLongDateTime(complaint.created_at),
    },
  ];
  if (complaint.resolved_at) {
    cells.push({
      icon: CalendarCheck,
      label: t("parent.complaints.resolvedLabel"),
      value: formatLongDateTime(complaint.resolved_at),
    });
  }
  if (room) {
    cells.push({ icon: DoorClosed, label: t("parent.complaints.roomLabel"), value: room });
  }

  return (
    <>
      <SheetHeader className="px-5 pb-3 pr-14 pt-5 text-left">
        <SheetTitle className="break-words font-display text-lg leading-snug">
          {complaint.title}
        </SheetTitle>
        <SheetDescription>
          {t("parent.complaints.detailsFor", { name: child.student_name })}
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-6">
        <HeroBanner
          variant="soft"
          tone={status.tone}
          icon={status.icon}
          title={status.label}
          titleAs="p"
          description={status.description}
        >
          {sla ? (
            <TonePill tone={sla.tone} icon={sla.icon}>
              {sla.label}
            </TonePill>
          ) : null}
        </HeroBanner>

        <DataStrip cells={cells} columns={2} />

        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold text-foreground">
            {t("parent.complaints.descriptionLabel")}
          </h3>
          <p className="whitespace-pre-line break-words text-sm text-muted-foreground">
            {complaint.description}
          </p>
        </section>

        {complaint.resolution_summary ? (
          <section className="rounded-2xl border border-success/30 bg-success/10 p-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-success">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t("parent.complaints.resolutionLabel")}
            </h3>
            <p className="mt-1 whitespace-pre-line break-words text-sm text-foreground">
              {complaint.resolution_summary}
            </p>
          </section>
        ) : null}

        {complaint.rating != null ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Star className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            {t("parent.complaints.rated", { rating: complaint.rating })}
          </p>
        ) : null}
      </div>
    </>
  );
}

/** "Expected by 15 Nov, 10:24 AM" / "Past expected time" for complaints still being worked on. */
function slaLine(
  t: ReturnType<typeof useTranslation>["t"],
  c: ComplaintWithRelations,
): { label: string; tone: "muted" | "danger"; icon: LucideIcon } | null {
  if (["RESOLVED", "CLOSED", "CANCELLED"].includes(c.status) || !c.sla_due_at) return null;
  const due = new Date(c.sla_due_at).getTime();
  if (Number.isNaN(due)) return null;
  if (c.sla_breached_at || due < Date.now()) {
    return { label: t("parent.complaints.slaOverdue"), tone: "danger", icon: AlertTriangle };
  }
  return {
    label: t("parent.complaints.slaDue", { time: formatLongDateTime(c.sla_due_at) }),
    tone: "muted",
    icon: Clock,
  };
}
