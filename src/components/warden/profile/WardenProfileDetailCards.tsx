import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CalendarDays,
  Droplet,
  Hash,
  HeartPulse,
  Home,
  Layers,
  Lock,
  Mail,
  Map as MapIcon,
  MapPin,
  Mars,
  Phone,
  PhoneCall,
  RotateCw,
  ShieldCheck,
  User,
  UserRoundPen,
  Venus,
  type LucideIcon,
} from "lucide-react";

import { formatIndianMobile } from "@/components/student/profile/personal/phone";
import {
  DataStrip,
  ProfileSectionCard,
  type DataCellProps,
  type ProfileSectionEditAction,
} from "@/components/student/profile/ProfileSectionCard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { WardenProfileEditSection } from "./fields";
import type { WardenProfileModel } from "./use-warden-profile";

/** Edit button for a section card: opens that section's sheet. Disabled while another edit is open. */
function sectionEditAction(
  model: WardenProfileModel,
  section: WardenProfileEditSection,
  ariaLabel: string,
): ProfileSectionEditAction {
  return {
    onClick: () => model.edit.begin(section),
    ariaLabel,
    disabled: !model.edit.canBegin,
  };
}

function genderIcon(gender: string | undefined): LucideIcon {
  if (gender === "Male") return Mars;
  if (gender === "Female") return Venus;
  return User;
}

/**
 * "Personal Information": DOB | Gender | Mobile | Blood Group strip, then full
 * name, alternate mobile and email. Edit opens the "personal" sheet.
 */
export function WardenPersonalInfoCard({ model }: { model: WardenProfileModel }) {
  const { personal } = model;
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

  const more: DataCellProps[] = [
    { icon: UserRoundPen, label: "Full Name", value: personal.fullName },
    {
      icon: Phone,
      label: "Alternate Mobile",
      value: formatIndianMobile(personal.alternatePhone),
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
      tone="info"
      title="Personal Information"
      summary="Name, DOB, Gender, Mobile, Email"
      cells={highlights}
      stripColumns={4}
      isDefaultOpen
      editAction={sectionEditAction(model, "personal", "Edit personal information")}
    >
      <DataStrip cells={more} columns={2} />
    </ProfileSectionCard>
  );
}

/** "Emergency Contact": name + number. Edit opens the "emergency" sheet. */
export function WardenEmergencyContactCard({ model }: { model: WardenProfileModel }) {
  const { emergency } = model;
  const number = formatIndianMobile(emergency.number);
  const summary =
    [emergency.name, number].filter((v): v is string => !!v).join(" · ") || "Not added yet";

  return (
    <ProfileSectionCard
      icon={HeartPulse}
      tone="danger"
      title="Emergency Contact"
      summary={summary}
      cells={[
        { icon: User, label: "Contact Name", value: emergency.name },
        { icon: PhoneCall, label: "Contact Number", value: number },
      ]}
      stripColumns={2}
      editAction={sectionEditAction(model, "emergency", "Edit emergency contact")}
    />
  );
}

/**
 * "Address": the street on its own full-width row, then City | State | Pincode
 * (as the student AddressCard). From `sm` the overrides swap the street's
 * divider to its bottom edge and re-align the column dividers (City starts
 * the row, Pincode does not). Edit opens the "address" sheet.
 */
export function WardenAddressCard({ model }: { model: WardenProfileModel }) {
  const { parts, display } = model.address;
  const cells: DataCellProps[] = [
    {
      icon: Home,
      label: "Street Address",
      value: parts?.line1.trim() || null,
      isWide: true,
      className: "sm:border-t-0 sm:pt-0 sm:border-b sm:pb-4",
    },
    {
      icon: Building2,
      label: "City",
      value: parts?.city.trim() || null,
      className: "sm:border-l-0 sm:pl-0",
    },
    { icon: MapIcon, label: "State", value: parts?.state.trim() || null },
    {
      icon: Hash,
      label: "Pincode",
      value: parts?.pincode.trim() || null,
      className: "sm:nth-[3n+1]:border-l sm:nth-[3n+1]:pl-4",
    },
  ];

  return (
    <ProfileSectionCard
      icon={MapPin}
      tone="violet"
      title="Address"
      summary={display ?? "Not added yet"}
      cells={cells}
      stripColumns={3}
      editAction={sectionEditAction(model, "address", "Edit address")}
    />
  );
}

/**
 * "Work Assignment" (read-only): role, employee ID, assigned property and
 * block(s) and since when — from the active WARDEN role assignments. These
 * are set by the hostel admin, never by the warden.
 */
export function WardenAssignmentCard({ model }: { model: WardenProfileModel }) {
  const { assignment } = model;

  const loadingValue = (
    <>
      <Skeleton className="h-5 w-24" aria-hidden="true" />
      <span className="sr-only">Loading…</span>
    </>
  );
  const unavailableValue = <span className="font-medium text-muted-foreground">Unavailable</span>;
  // Loading → skeleton; failed lookup with nothing cached → "Unavailable"
  // (never a made-up value such as "All Blocks").
  const valueOf = (value: string | null | undefined) =>
    assignment.isLoading ? loadingValue : assignment.isUnavailable ? unavailableValue : value;

  const cells: DataCellProps[] = [
    { icon: ShieldCheck, label: "Role", value: "Warden" },
    { icon: BadgeCheck, label: "Employee ID", value: valueOf(assignment.employeeId) },
    { icon: Building2, label: "Assigned Property", value: valueOf(assignment.propertyLabel) },
    { icon: Layers, label: "Assigned Block(s)", value: valueOf(assignment.blocksLabel) },
    { icon: CalendarDays, label: "Assigned Since", value: valueOf(assignment.assignedSince) },
  ];

  const summary = assignment.isLoading
    ? "Loading your assignment…"
    : assignment.isUnavailable
      ? "Couldn't load your assignment"
      : [assignment.propertyLabel, assignment.blocksLabel].filter(Boolean).join(" · ") ||
        "Not assigned";

  return (
    <ProfileSectionCard
      icon={Building2}
      tone="primary"
      title="Work Assignment"
      summary={summary}
      cells={cells}
      stripColumns={2}
    >
      {assignment.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Could not load your assignment.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10"
            onClick={assignment.retry}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : null}
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Set by your hostel admin. Ask them if any of this needs to change.
      </p>
    </ProfileSectionCard>
  );
}
