/**
 * Editable fields of the Accountant profile (`profiles` row), grouped into the
 * sections that open as edit sheets. Labels, placeholders, DOM ids ("ac-*")
 * and select options are the ones the old single-page form used; `errorKey`
 * is the `accountantProfileEditSchema` issue path[0] the save mutation keys
 * errors by (all four address parts share "address", exactly as before).
 *
 * Email is NOT here: for accountants it is auth-controlled and read-only
 * (absent from accountantProfileEditSchema), as it always was.
 *
 * The meta shapes are the Warden's (same three sections, same input/select
 * kinds), imported rather than duplicated.
 */
import type {
  WardenProfileEditSection,
  WardenProfileFieldMeta,
} from "@/components/warden/profile/fields";

export const ACCOUNTANT_PROFILE_FIELD_NAMES = [
  "fullName",
  "dateOfBirth",
  "gender",
  "phone",
  "alternatePhone",
  "bloodGroup",
  "emergencyContactName",
  "emergencyContactNumber",
  "addrLine1",
  "addrCity",
  "addrState",
  "addrPincode",
] as const;

export type AccountantProfileFieldName = (typeof ACCOUNTANT_PROFILE_FIELD_NAMES)[number];

export type AccountantProfileEditSection = WardenProfileEditSection;

export const ACCOUNTANT_PROFILE_EDIT_SECTIONS: readonly AccountantProfileEditSection[] = [
  "personal",
  "emergency",
  "address",
];

/**
 * What is open for editing: one section's sheet, a photo-only edit (header
 * Save / Cancel bar — the old photo menu's "Edit"), or "all" — the full-page
 * form on /accountant/profile/edit.
 */
export type AccountantProfileEditTarget = AccountantProfileEditSection | "photo" | "all";

export const ACCOUNTANT_PROFILE_SECTION_LABELS: Record<AccountantProfileEditSection, string> = {
  personal: "Personal information",
  emergency: "Emergency contact",
  address: "Address",
};

export type AccountantProfileFieldMeta = WardenProfileFieldMeta;

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

export const ACCOUNTANT_PROFILE_FIELD_META: Record<
  AccountantProfileFieldName,
  AccountantProfileFieldMeta
> = {
  fullName: {
    kind: "input",
    label: "Full Name",
    id: "ac-name",
    section: "personal",
    errorKey: "fullName",
    placeholder: "Enter your full name",
    autoComplete: "name",
    maxLength: 80,
  },
  dateOfBirth: {
    kind: "input",
    type: "date",
    label: "Date of Birth",
    id: "ac-dob",
    section: "personal",
    errorKey: "dateOfBirth",
    placeholder: "",
    autoComplete: "bday",
  },
  gender: {
    kind: "select",
    label: "Gender",
    id: "ac-gender",
    section: "personal",
    errorKey: "gender",
    placeholder: "Select gender",
    options: [
      { value: "MALE", label: "Male" },
      { value: "FEMALE", label: "Female" },
      { value: "OTHER", label: "Other" },
    ],
  },
  phone: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Phone Number",
    id: "ac-phone",
    section: "personal",
    errorKey: "phone",
    placeholder: "Enter phone number",
    autoComplete: "tel",
  },
  alternatePhone: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Alternate Phone",
    id: "ac-altphone",
    section: "personal",
    errorKey: "alternatePhone",
    placeholder: "Enter alternate phone",
    autoComplete: "tel",
  },
  bloodGroup: {
    kind: "select",
    label: "Blood Group",
    id: "ac-blood",
    section: "personal",
    errorKey: "bloodGroup",
    placeholder: "Select blood group",
    options: BLOOD_GROUPS.map((bg) => ({ value: bg, label: bg })),
  },
  emergencyContactName: {
    kind: "input",
    label: "Emergency Contact Name",
    id: "ac-ecname",
    section: "emergency",
    errorKey: "emergencyContactName",
    placeholder: "Enter contact name",
    autoComplete: "off",
    maxLength: 120,
  },
  emergencyContactNumber: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Emergency Contact Number",
    id: "ac-ecnumber",
    section: "emergency",
    errorKey: "emergencyContactNumber",
    placeholder: "Enter contact number",
    autoComplete: "off",
  },
  addrLine1: {
    kind: "input",
    label: "Address",
    id: "ac-addr1",
    section: "address",
    errorKey: "address",
    placeholder: "Street address",
    autoComplete: "street-address",
    maxLength: 200,
  },
  addrCity: {
    kind: "input",
    label: "City",
    id: "ac-city",
    section: "address",
    errorKey: "address",
    placeholder: "City",
    autoComplete: "address-level2",
    maxLength: 80,
  },
  addrState: {
    kind: "input",
    label: "State",
    id: "ac-state",
    section: "address",
    errorKey: "address",
    placeholder: "State",
    autoComplete: "address-level1",
    maxLength: 80,
  },
  addrPincode: {
    kind: "input",
    inputMode: "numeric",
    label: "Pincode",
    id: "ac-pincode",
    section: "address",
    errorKey: "address",
    placeholder: "Pincode",
    autoComplete: "postal-code",
    maxLength: 12,
  },
};

export const ACCOUNTANT_PROFILE_SECTION_FIELDS: Record<
  AccountantProfileEditSection,
  AccountantProfileFieldName[]
> = {
  personal: ACCOUNTANT_PROFILE_FIELD_NAMES.filter(
    (n) => ACCOUNTANT_PROFILE_FIELD_META[n].section === "personal",
  ),
  emergency: ACCOUNTANT_PROFILE_FIELD_NAMES.filter(
    (n) => ACCOUNTANT_PROFILE_FIELD_META[n].section === "emergency",
  ),
  address: ACCOUNTANT_PROFILE_FIELD_NAMES.filter(
    (n) => ACCOUNTANT_PROFILE_FIELD_META[n].section === "address",
  ),
};
