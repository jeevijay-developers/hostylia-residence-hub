import {
  CalendarDays,
  Droplet,
  Lock,
  Mail,
  Mars,
  Phone,
  User,
  UserRoundPen,
  Venus,
  type LucideIcon,
} from "lucide-react";

import { DataStrip, ProfileSectionCard, type DataCellProps } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";
import { formatIndianMobile } from "./phone";
import { sectionEditAction } from "./section-edit-action";

function genderIcon(gender: string | undefined): LucideIcon {
  if (gender === "Male") return Mars;
  if (gender === "Female") return Venus;
  return User;
}

/**
 * "Personal Information" card (mockup 32): DOB | Gender | Mobile | Blood Group
 * strip, then name, Student ID (read-only) and email. Edit opens the
 * "personal" sheet (full name, DOB, gender, mobile, email, blood group).
 */
export function PersonalInfoCard({ model }: { model: StudentProfileModel }) {
  const { personal, identity } = model;

  // Mockup 32's short labels so four cells fit one row from `sm`; values stay
  // text-sm until `lg` (the strip is narrowest between sm and lg). The edit
  // sheet keeps the full field names ("Date of Birth", "Mobile Number").
  const highlightValue = "sm:text-sm lg:text-base";
  const highlights: DataCellProps[] = [
    {
      icon: CalendarDays,
      label: "DOB",
      value: personal.dateOfBirth,
      valueClassName: highlightValue,
    },
    {
      icon: genderIcon(personal.gender),
      label: "Gender",
      value: personal.gender,
      valueClassName: highlightValue,
    },
    {
      icon: Phone,
      label: "Mobile",
      value: formatIndianMobile(personal.phone),
      valueClassName: highlightValue,
    },
    {
      icon: Droplet,
      label: "Blood Group",
      value: personal.bloodGroup,
      valueClassName: highlightValue,
    },
  ];

  const identityCells: DataCellProps[] = [
    { icon: UserRoundPen, label: "Full Name", value: personal.fullName },
    {
      icon: Lock,
      label: "Student ID",
      value: identity.admissionNumber ? (
        <>
          {identity.admissionNumber}
          <span className="sr-only"> (assigned by your hostel, cannot be edited)</span>
        </>
      ) : null,
    },
    {
      icon: Mail,
      label: "Email",
      value: personal.email,
      isWide: true,
      valueClassName: "break-all",
    },
  ];

  return (
    <ProfileSectionCard
      icon={User}
      title="Personal Information"
      summary="Name, DOB, Gender, Mobile, Blood Group"
      cells={highlights}
      stripColumns={4}
      editAction={sectionEditAction(model, "personal", "Edit personal information")}
    >
      <DataStrip cells={identityCells} columns={2} />
    </ProfileSectionCard>
  );
}
