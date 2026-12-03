import type { ReactNode } from "react";
import { Building2, DoorClosed, Layers, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TonePill, softCardClasses, toneBlobClasses } from "@/components/student/ui";
import { studentStatusPresentation } from "@/components/student/profile/format";
import { childStatusLabel } from "@/components/parent/profile/profile-format";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { ChildAvatar } from "./ChildAvatar";
import { childRoomValue } from "./child-format";

export interface ChildHeaderCardProps {
  child: ParentChild;
  /** Optional trailing slot (e.g. a small "View profile" link). */
  action?: ReactNode;
  /** Heading level for the child's name (the screen's sr-only h1 sits above). */
  headingAs?: "h2" | "h3";
  className?: string;
}

/**
 * Child summary card for parent screens (the card version of the student
 * ProfileHeaderCard): photo / initial, name, admission number, status pill
 * (colour + icon + text) and — only when `can_view_room_allocation` is on — a
 * Building | Block | Room strip.
 */
export function ChildHeaderCard({
  child,
  action,
  headingAs: Heading = "h2",
  className,
}: ChildHeaderCardProps) {
  const { t } = useTranslation();
  const status = studentStatusPresentation(child.status);

  return (
    <section
      aria-label={t("parent.childHeader.summaryLabel", { name: child.student_name })}
      className={cn(softCardClasses, "relative isolate overflow-hidden p-4 sm:p-5", className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -right-16 -top-16 -z-10 h-48 w-48 rounded-full blur-3xl",
          toneBlobClasses.primary,
        )}
      />

      <div className="flex items-center gap-4">
        <ChildAvatar
          child={child}
          size="lg"
          className="shadow-card-ambient ring-4 ring-background"
        />
        <div className="min-w-0 flex-1">
          <Heading className="font-display text-lg font-bold leading-tight text-foreground wrap-break-word sm:text-xl">
            {child.student_name}
          </Heading>
          {child.admission_number ? (
            <p className="mt-1 text-sm text-muted-foreground">
              <abbr title={t("parent.childHeader.admissionNumber")} className="no-underline">
                {t("parent.childHeader.id")}
              </abbr>
              : <span className="font-medium text-foreground/80">{child.admission_number}</span>
            </p>
          ) : null}
          {/* Status is empty when the hostel turned "view child profile" off for this link. */}
          {child.status ? (
            <TonePill tone={status.tone} icon={status.icon} className="mt-2">
              {childStatusLabel(t, child.status, status.label)}
            </TonePill>
          ) : null}
        </div>
        {action ? <div className="shrink-0 self-start">{action}</div> : null}
      </div>

      {child.can_view_room_allocation ? (
        <dl className="mt-4 grid grid-cols-3 divide-x divide-border/70 border-t border-border/70 pt-4">
          <StripCell
            icon={Building2}
            label={t("parent.childHeader.building")}
            value={child.property_name || null}
          />
          <StripCell icon={Layers} label={t("parent.childHeader.block")} value={child.block_name} />
          <StripCell
            icon={DoorClosed}
            label={t("parent.childHeader.room")}
            value={childRoomValue(child)}
          />
        </dl>
      ) : null}
    </section>
  );
}

function StripCell({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 items-start gap-2 px-2 first:pl-0 last:pr-0 sm:gap-3 sm:px-4">
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="text-sm font-semibold text-foreground wrap-break-word">
          {value ? (
            value
          ) : (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">{t("parent.childHeader.notAllocated")}</span>
            </>
          )}
        </dd>
      </div>
    </div>
  );
}
