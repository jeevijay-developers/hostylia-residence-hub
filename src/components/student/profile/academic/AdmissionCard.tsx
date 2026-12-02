import { CalendarCheck, ClipboardList, Lock, UserCheck } from "lucide-react";

import { TonePill } from "@/components/student/ui";
import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

export interface AdmissionCardProps {
  model: StudentProfileModel;
}

/**
 * Read-only admission record: Student ID (admission number), student status
 * (colour + icon + text) and the joining date. None of these were ever
 * editable by the student.
 */
export function AdmissionCard({ model }: AdmissionCardProps) {
  const { identity } = model;
  const { label, tone, icon } = identity.statusPresentation;

  return (
    <ProfileSectionCard
      icon={ClipboardList}
      tone="info"
      title="Admission"
      summary="Student ID, status and joining date"
      stripColumns={3}
      cells={[
        { icon: Lock, label: "Student ID", value: identity.admissionNumber },
        {
          icon: UserCheck,
          label: "Status",
          value: (
            <TonePill tone={tone} icon={icon}>
              {label}
            </TonePill>
          ),
        },
        { icon: CalendarCheck, label: "Joined on", value: identity.joinedOn },
      ]}
    />
  );
}
