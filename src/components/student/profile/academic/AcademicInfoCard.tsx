import { BookOpen, Building2, CalendarDays, GraduationCap } from "lucide-react";

import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

export interface AcademicInfoCardProps {
  model: StudentProfileModel;
}

/**
 * "Academic Information" (old page's Academic card): Institute, Course and
 * Academic Year / Batch. Editable through the shared "academic" edit sheet —
 * same fields, ids, limits and validators as before (see `fields.ts`).
 */
export function AcademicInfoCard({ model }: AcademicInfoCardProps) {
  const { academic, canEdit, edit } = model;

  return (
    <ProfileSectionCard
      icon={GraduationCap}
      tone="success"
      title="Academic Information"
      summary="Institute, course and academic year"
      stripColumns={2}
      cells={[
        { icon: BookOpen, label: "Course", value: academic.course },
        { icon: CalendarDays, label: "Academic Year / Batch", value: academic.academicYear },
        { icon: Building2, label: "Institute", value: academic.institute, isWide: true },
      ]}
      editAction={
        canEdit
          ? {
              onClick: () => edit.begin("academic"),
              ariaLabel: "Edit academic information",
              disabled: !edit.canBegin,
            }
          : undefined
      }
    />
  );
}
