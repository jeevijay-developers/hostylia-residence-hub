import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BedDouble,
  Building2,
  ChevronRight,
  CircleCheck,
  CircleMinus,
  DoorClosed,
  HeartPulse,
  IdCard,
  Star,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { ChildAvatar } from "@/components/parent/ui";
import { studentStatusPresentation } from "@/components/student/profile/format";
import { DataStrip, type DataCellProps } from "@/components/student/profile/ProfileSectionCard";
import { TonePill, softCardClasses } from "@/components/student/ui";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { supabase } from "@/integrations/supabase/client";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { PARENT_ACCESS_ITEMS, childStatusLabel, relationshipLabel } from "./profile-format";
import type { GuardianRelation } from "./use-parent-profile";

const OPEN_ALLOCATION_STATUSES = [
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVE_OUT_INSPECTION",
  "PENDING_AGREEMENT",
  "PENDING_PAYMENT",
];

type LinkedStudent = NonNullable<GuardianRelation["students"]>;

/**
 * One linked child on the parent's profile (the old "Student Details" item):
 * photo, name, relationship, primary / emergency-contact badges, status, ID,
 * property, and — only when `can_view_room_allocation` is on — block, room and
 * bed. Below it, a read-only list of what this guardian may see for the child.
 *
 * Queries keep their old keys (["parent-student-property", propertyId],
 * ["parent-student-allocation", studentId]); the allocation lookup now only
 * runs when the room-allocation flag is on (RLS returned nothing useful
 * otherwise, and placement must never show without the flag).
 */
export function ParentLinkedChildCard({
  relation,
  student,
  linked,
}: {
  relation: GuardianRelation;
  student: LinkedStudent;
  /** Same child from the RLS-gated linked-children list (permission flags, photo). */
  linked: ParentChild | undefined;
}) {
  const { t } = useTranslation();
  const [isAccessOpen, setAccessOpen] = useState(false);
  const canSeeRoom = linked?.can_view_room_allocation ?? false;
  const status = studentStatusPresentation(student.status);

  const propertyQ = useQuery({
    queryKey: ["parent-student-property", student.property_id],
    enabled: !!student.property_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("properties")
        .select("name")
        .eq("id", student.property_id)
        .single();
      if (error) throw error;
      return data;
    },
  });

  const allocQ = useQuery({
    queryKey: ["parent-student-allocation", student.id],
    enabled: !!student.id && canSeeRoom,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("allocations")
        .select("id, status, bed:beds(code, room:rooms(room_number), block:blocks(name))")
        .eq("student_id", student.id)
        .in("status", OPEN_ALLOCATION_STATUSES)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const bed = (canSeeRoom ? allocQ.data?.bed : null) as
    | { code: string; room: { room_number: string } | null; block: { name: string } | null }
    | null
    | undefined;

  const cells: DataCellProps[] = [
    { icon: IdCard, label: t("parent.profileScreen.studentId"), value: student.admission_number },
    {
      icon: Building2,
      label: t("parent.profileScreen.property"),
      value: propertyQ.data?.name ?? linked?.property_name ?? null,
    },
  ];
  if (canSeeRoom) {
    const blockRoom = bed
      ? [bed.block?.name, bed.room?.room_number].filter(Boolean).join(" · ") || null
      : null;
    cells.push(
      { icon: DoorClosed, label: t("parent.profileScreen.blockRoom"), value: blockRoom },
      { icon: BedDouble, label: t("parent.profileScreen.bed"), value: bed?.code ?? null },
    );
  }

  const relationship = relationshipLabel(t, relation.relationship);
  const photoChild = { student_name: student.full_name, photo_path: linked?.photo_path ?? null };

  return (
    <li className={cn(softCardClasses, "space-y-3 p-3 sm:p-4")}>
      <div className="flex items-center gap-3">
        <ChildAvatar child={photoChild} size="md" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold text-foreground">{student.full_name}</h3>
          <p className="truncate text-sm text-muted-foreground">
            {relationship ?? t("parent.profileScreen.guardian")}
          </p>
        </div>
        <TonePill tone={status.tone} icon={status.icon} className="shrink-0">
          {childStatusLabel(t, student.status, status.label)}
        </TonePill>
      </div>

      {relation.is_primary || relation.is_emergency_contact ? (
        <div className="flex flex-wrap gap-1.5">
          {relation.is_primary ? (
            <TonePill tone="primary" icon={Star}>
              {t("parent.profileScreen.primaryGuardian")}
            </TonePill>
          ) : null}
          {relation.is_emergency_contact ? (
            <TonePill tone="info" icon={HeartPulse}>
              {t("parent.profileScreen.emergencyContact")}
            </TonePill>
          ) : null}
        </div>
      ) : null}

      <DataStrip cells={cells} columns={canSeeRoom ? 4 : 2} />

      <Collapsible open={isAccessOpen} onOpenChange={setAccessOpen}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-1 text-left text-sm font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("parent.profileScreen.accessTitle")}
            <ChevronRight
              className="h-4 w-4 shrink-0 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          {linked ? (
            <>
              <p className="mb-2 text-xs text-muted-foreground">
                {t("parent.profileScreen.accessHint")}
              </p>
              <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
                {PARENT_ACCESS_ITEMS.map(({ flag, key, icon: Icon }) => {
                  const isOn = linked[flag];
                  return (
                    <li
                      key={flag}
                      className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-sm"
                    >
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {t(`parent.profileScreen.access.${key}`)}
                      </span>
                      {isOn ? (
                        <TonePill tone="success" icon={CircleCheck}>
                          {t("parent.profileScreen.accessOn")}
                        </TonePill>
                      ) : (
                        <TonePill tone="muted" icon={CircleMinus}>
                          {t("parent.profileScreen.accessOff")}
                        </TonePill>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("parent.profileScreen.accessUnavailable")}
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
