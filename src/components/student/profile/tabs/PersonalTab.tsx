import { EditingLockedNote } from "../EditingLockedNote";
import { AddressCard } from "../personal/AddressCard";
import { EmergencyContactCard } from "../personal/EmergencyContactCard";
import { PersonalInfoCard } from "../personal/PersonalInfoCard";
import type { StudentProfileModel } from "../use-student-profile";

export interface PersonalTabProps {
  model: StudentProfileModel;
}

/**
 * "Personal Info" tab (mockups 31/32): expandable section cards for personal
 * information, emergency contact and address. Each card's Edit button opens
 * that section's edit sheet (mounted by StudentProfileScreen), which reuses the
 * original fields, validators and save mutation from `useStudentProfile`.
 * Photo change/remove lives in the header card.
 *
 * When the hostel has turned profile editing off (`!model.canEdit`) the Edit
 * buttons are hidden (see section-edit-action.ts), so a short note says why.
 */
export function PersonalTab({ model }: PersonalTabProps) {
  return (
    <>
      {model.canEdit ? null : <EditingLockedNote />}
      <PersonalInfoCard model={model} />
      <EmergencyContactCard model={model} />
      <AddressCard model={model} />
    </>
  );
}
