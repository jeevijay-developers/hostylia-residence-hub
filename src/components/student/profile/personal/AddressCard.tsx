import { Building2, Hash, Home, Map as MapIcon, MapPin } from "lucide-react";

import { ProfileSectionCard, type DataCellProps } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";
import { sectionEditAction } from "./section-edit-action";

/**
 * "Address" card: profiles.address jsonb { line1, city, state, pincode }, read
 * in postal order (street, then City | State | Pincode) like the old page's
 * formatProfileAddress line. Edit opens the "address" sheet (Address / City /
 * State / Pincode).
 *
 * DataStrip styles wide cells as a trailing row (top divider) and puts a
 * divider before every cell that does not start a 3-column row. With the wide
 * street cell first, the narrow cells shift by one, so the per-cell classes
 * below swap the street's divider to its bottom edge and re-align the column
 * dividers (City starts the row, Pincode does not).
 */
export function AddressCard({ model }: { model: StudentProfileModel }) {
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
      title="Address"
      summary={display ? "Current/Residential address" : "No address added yet"}
      cells={cells}
      stripColumns={3}
      editAction={sectionEditAction(model, "address", "Edit address")}
    />
  );
}
