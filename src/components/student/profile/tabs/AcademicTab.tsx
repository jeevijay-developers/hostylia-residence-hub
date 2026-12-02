import { AcademicInfoCard } from "../academic/AcademicInfoCard";
import { AdmissionCard } from "../academic/AdmissionCard";
import { HostelStayCard } from "../academic/HostelStayCard";
import { EditingLockedNote } from "../EditingLockedNote";
import type { StudentProfileModel } from "../use-student-profile";

export interface AcademicTabProps {
  model: StudentProfileModel;
}

/**
 * "Academic" tab: studies (institute, course, academic year — editable via the
 * shared "academic" sheet), the read-only admission record, and the read-only
 * hostel stay (building, block, floor, room, bed).
 */
export function AcademicTab({ model }: AcademicTabProps) {
  return (
    <>
      {model.canEdit ? null : <EditingLockedNote />}
      <AcademicInfoCard model={model} />
      <AdmissionCard model={model} />
      <HostelStayCard model={model} />
    </>
  );
}
