/**
 * Editable fields of the Warden profile (`profiles` row), grouped into the
 * sections that open as edit sheets. Labels, placeholders and select options
 * are the ones the old single-page form used; `errorKey` is the
 * `wardenProfileEditSchema` issue path[0] the save mutation keys errors by
 * (all four address parts share "address", exactly as before).
 */

export const WARDEN_PROFILE_FIELD_NAMES = [
  "fullName",
  "dateOfBirth",
  "gender",
  "phone",
  "alternatePhone",
  "email",
  "bloodGroup",
  "emergencyContactName",
  "emergencyContactNumber",
  "addrLine1",
  "addrCity",
  "addrState",
  "addrPincode",
] as const;

export type WardenProfileFieldName = (typeof WARDEN_PROFILE_FIELD_NAMES)[number];

export type WardenProfileEditSection = "personal" | "emergency" | "address";

/**
 * What is open for editing: one section's sheet, a photo-only edit (header
 * Save / Cancel bar), or "all" — the full-page form on /warden/profile/edit.
 */
export type WardenProfileEditTarget = WardenProfileEditSection | "photo" | "all";

export const WARDEN_PROFILE_SECTION_LABELS: Record<WardenProfileEditSection, string> = {
  personal: "Personal information",
  emergency: "Emergency contact",
  address: "Address",
};

interface FieldMetaBase {
  label: string;
  /** DOM id of the control (labels and aria-describedby hang off it). */
  id: string;
  section: WardenProfileEditSection;
  /** Key in `edit.errors` (wardenProfileEditSchema path[0]). */
  errorKey: string;
  placeholder: string;
}

export interface InputFieldMeta extends FieldMetaBase {
  kind: "input";
  type?: "text" | "email" | "tel" | "date";
  inputMode?: "text" | "email" | "tel" | "numeric";
  autoComplete?: string;
  maxLength?: number;
}

export interface SelectFieldMeta extends FieldMetaBase {
  kind: "select";
  options: ReadonlyArray<{ value: string; label: string }>;
}

export type WardenProfileFieldMeta = InputFieldMeta | SelectFieldMeta;

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

const PHONE_PLACEHOLDER_HINT = "e.g. +919876543210";

export const WARDEN_PROFILE_FIELD_META: Record<WardenProfileFieldName, WardenProfileFieldMeta> = {
  fullName: {
    kind: "input",
    label: "Full Name",
    id: "wp-name",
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
    id: "wp-dob",
    section: "personal",
    errorKey: "dateOfBirth",
    placeholder: "",
    autoComplete: "bday",
  },
  gender: {
    kind: "select",
    label: "Gender",
    id: "wp-gender",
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
    label: "Mobile Number",
    id: "wp-phone",
    section: "personal",
    errorKey: "phone",
    placeholder: PHONE_PLACEHOLDER_HINT,
    autoComplete: "tel",
  },
  alternatePhone: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Alternate Mobile Number",
    id: "wp-altphone",
    section: "personal",
    errorKey: "alternatePhone",
    placeholder: PHONE_PLACEHOLDER_HINT,
    autoComplete: "tel",
  },
  email: {
    kind: "input",
    type: "email",
    inputMode: "email",
    label: "Email",
    id: "wp-email",
    section: "personal",
    errorKey: "email",
    placeholder: "Enter email",
    autoComplete: "email",
    maxLength: 255,
  },
  bloodGroup: {
    kind: "select",
    label: "Blood Group",
    id: "wp-blood",
    section: "personal",
    errorKey: "bloodGroup",
    placeholder: "Select blood group",
    options: BLOOD_GROUPS.map((bg) => ({ value: bg, label: bg })),
  },
  emergencyContactName: {
    kind: "input",
    label: "Emergency Contact Name",
    id: "wp-ecname",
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
    id: "wp-ecnumber",
    section: "emergency",
    errorKey: "emergencyContactNumber",
    placeholder: PHONE_PLACEHOLDER_HINT,
    autoComplete: "off",
  },
  addrLine1: {
    kind: "input",
    label: "Address",
    id: "wp-addr1",
    section: "address",
    errorKey: "address",
    placeholder: "Street address",
    autoComplete: "street-address",
    maxLength: 200,
  },
  addrCity: {
    kind: "input",
    label: "City",
    id: "wp-city",
    section: "address",
    errorKey: "address",
    placeholder: "City",
    autoComplete: "address-level2",
    maxLength: 80,
  },
  addrState: {
    kind: "input",
    label: "State",
    id: "wp-state",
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
    id: "wp-pincode",
    section: "address",
    errorKey: "address",
    placeholder: "Pincode",
    autoComplete: "postal-code",
    maxLength: 12,
  },
};

export const WARDEN_PROFILE_SECTION_FIELDS: Record<
  WardenProfileEditSection,
  WardenProfileFieldName[]
> = {
  personal: WARDEN_PROFILE_FIELD_NAMES.filter(
    (n) => WARDEN_PROFILE_FIELD_META[n].section === "personal",
  ),
  emergency: WARDEN_PROFILE_FIELD_NAMES.filter(
    (n) => WARDEN_PROFILE_FIELD_META[n].section === "emergency",
  ),
  address: WARDEN_PROFILE_FIELD_NAMES.filter(
    (n) => WARDEN_PROFILE_FIELD_META[n].section === "address",
  ),
};
