import { Phone, User } from "lucide-react";

import { ProfileSectionCard, type DataCellProps } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";
import { formatIndianMobile, telHref } from "./phone";
import { sectionEditAction } from "./section-edit-action";

/**
 * "Emergency Contact" card: contact name + phone (tap to call). Edit opens the
 * "emergency" sheet (Emergency Contact Name / Emergency Contact Phone).
 */
export function EmergencyContactCard({ model }: { model: StudentProfileModel }) {
  const { name, number } = model.emergency;
  const contactName = name?.trim() || null;
  const display = formatIndianMobile(number);
  const href = telHref(number);
  const isEmpty = !contactName && !display;

  const cells: DataCellProps[] = [
    { icon: User, label: "Contact Name", value: contactName },
    {
      icon: Phone,
      label: "Phone Number",
      value:
        display && href ? (
          <a
            href={href}
            aria-label={`Call ${contactName ?? "emergency contact"} on ${display}`}
            className="-my-2 inline-flex min-h-10 items-center rounded-md text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {display}
          </a>
        ) : (
          display
        ),
    },
  ];

  return (
    <ProfileSectionCard
      icon={Phone}
      title="Emergency Contact"
      summary={isEmpty ? "No emergency contact added yet" : "Contact person and phone number"}
      cells={cells}
      stripColumns={2}
      editAction={sectionEditAction(model, "emergency", "Edit emergency contact")}
    />
  );
}
