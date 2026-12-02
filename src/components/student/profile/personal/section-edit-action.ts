import type { ProfileEditSection } from "../fields";
import type { ProfileSectionEditAction } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

/**
 * Edit button for a section card: opens that section's edit sheet (mounted by
 * StudentProfileScreen). Disabled while another edit (e.g. a photo-only edit)
 * is open.
 *
 * Hidden without `profile.edit` permission. This is a DELIBERATE change from
 * the old page, which computed `canEdit` but only used it for KYC uploads, so
 * its "Edit Profile" button showed even when an admin had turned
 * `student_profile_edit` off. `useStudentPermissions().can` defaults to true,
 * so only students with that override lose the Edit buttons; PersonalTab
 * explains why they are missing.
 */
export function sectionEditAction(
  model: StudentProfileModel,
  section: ProfileEditSection,
  ariaLabel: string,
): ProfileSectionEditAction | undefined {
  if (!model.canEdit) return undefined;
  return {
    onClick: () => model.edit.begin(section),
    ariaLabel,
    disabled: !model.edit.canBegin,
  };
}
