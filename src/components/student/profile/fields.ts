/**
 * Static description of the student's self-editable profile fields: which
 * section each belongs to, its form-error key (the studentSelfProfileSchema
 * issue path, flattened with ".") and its input metadata (label, id, limits).
 * Labels, ids and max lengths are the ones the original profile page used.
 */

/** Editable sections. Each opens its own edit sheet in the redesigned page. */
export type ProfileEditSection = "personal" | "academic" | "emergency" | "address";

/** What is being edited: one section, or only the photo (camera button). */
export type ProfileEditTarget = ProfileEditSection | "photo";

export type ProfileFieldName =
  | "fullName"
  | "dateOfBirth"
  | "gender"
  | "phone"
  | "email"
  | "bloodGroup"
  | "academicInstitute"
  | "courseName"
  | "academicYear"
  | "emergencyContactName"
  | "emergencyContactNumber"
  | "addrLine1"
  | "addrCity"
  | "addrState"
  | "addrPincode";

export const PROFILE_SECTION_FIELDS: Record<ProfileEditSection, readonly ProfileFieldName[]> = {
  personal: ["fullName", "dateOfBirth", "gender", "phone", "email", "bloodGroup"],
  academic: ["academicInstitute", "courseName", "academicYear"],
  emergency: ["emergencyContactName", "emergencyContactNumber"],
  // PIN first: entering it fills City and State; the street address is typed by hand.
  address: ["addrPincode", "addrCity", "addrState", "addrLine1"],
};

export const PROFILE_SECTION_LABELS: Record<ProfileEditSection, string> = {
  personal: "Personal Information",
  academic: "Academic Information",
  emergency: "Emergency Contact",
  address: "Address",
};

export interface ProfileSelectOption {
  value: string;
  label: string;
}

export const GENDER_OPTIONS: readonly ProfileSelectOption[] = [
  { value: "MALE", label: "Male" },
  { value: "FEMALE", label: "Female" },
  { value: "OTHER", label: "Other" },
];

export const BLOOD_GROUP_OPTIONS: readonly ProfileSelectOption[] = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
].map((bg) => ({ value: bg, label: bg }));

interface ProfileFieldMetaBase {
  label: string;
  /** DOM id (same ids the original page used). */
  id: string;
  /** Key in `edit.errors` (studentSelfProfileSchema issue path). */
  errorKey: string;
  section: ProfileEditSection;
}

export interface ProfileInputFieldMeta extends ProfileFieldMetaBase {
  kind: "input";
  type: "text" | "tel" | "email" | "date";
  inputMode?: "text" | "tel" | "numeric" | "email";
  maxLength?: number;
  placeholder?: string;
  autoComplete?: string;
}

export interface ProfileSelectFieldMeta extends ProfileFieldMetaBase {
  kind: "select";
  options: readonly ProfileSelectOption[];
  placeholder: string;
}

export type ProfileFieldMeta = ProfileInputFieldMeta | ProfileSelectFieldMeta;

export const PROFILE_FIELD_META: Record<ProfileFieldName, ProfileFieldMeta> = {
  fullName: {
    kind: "input",
    type: "text",
    label: "Full Name",
    id: "s-name",
    errorKey: "full_name",
    section: "personal",
    maxLength: 120,
    autoComplete: "name",
  },
  dateOfBirth: {
    kind: "input",
    type: "date",
    label: "Date of Birth",
    id: "s-dob",
    errorKey: "date_of_birth",
    section: "personal",
    autoComplete: "bday",
  },
  gender: {
    kind: "select",
    label: "Gender",
    id: "s-gender",
    errorKey: "gender",
    section: "personal",
    options: GENDER_OPTIONS,
    placeholder: "Select",
  },
  phone: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Mobile Number",
    id: "s-phone",
    errorKey: "phone",
    section: "personal",
    maxLength: 10,
    placeholder: "9876543210",
    autoComplete: "tel-national",
  },
  email: {
    kind: "input",
    type: "email",
    inputMode: "email",
    label: "Email",
    id: "s-email",
    errorKey: "email",
    section: "personal",
    maxLength: 255,
    autoComplete: "email",
  },
  bloodGroup: {
    kind: "select",
    label: "Blood Group",
    id: "s-blood",
    errorKey: "blood_group",
    section: "personal",
    options: BLOOD_GROUP_OPTIONS,
    placeholder: "Select",
  },
  academicInstitute: {
    kind: "input",
    type: "text",
    label: "Institute",
    id: "s-inst",
    errorKey: "academic_institute",
    section: "academic",
    maxLength: 160,
  },
  courseName: {
    kind: "input",
    type: "text",
    label: "Course",
    id: "s-course",
    errorKey: "course_name",
    section: "academic",
    maxLength: 160,
  },
  academicYear: {
    kind: "input",
    type: "text",
    label: "Academic Year / Batch",
    id: "s-batch",
    errorKey: "academic_year",
    section: "academic",
    maxLength: 40,
  },
  emergencyContactName: {
    kind: "input",
    type: "text",
    label: "Emergency Contact Name",
    id: "s-ecname",
    errorKey: "emergency_contact_name",
    section: "emergency",
    maxLength: 120,
  },
  emergencyContactNumber: {
    kind: "input",
    type: "tel",
    inputMode: "tel",
    label: "Emergency Contact Phone",
    id: "s-ecphone",
    errorKey: "emergency_contact_number",
    section: "emergency",
    maxLength: 10,
    placeholder: "9876543210",
  },
  addrLine1: {
    kind: "input",
    type: "text",
    label: "Address",
    id: "s-addr1",
    errorKey: "address.line1",
    section: "address",
    maxLength: 200,
    placeholder: "Street address",
    autoComplete: "street-address",
  },
  addrCity: {
    kind: "input",
    type: "text",
    label: "City",
    id: "s-city",
    errorKey: "address.city",
    section: "address",
    maxLength: 80,
    autoComplete: "address-level2",
  },
  addrState: {
    kind: "input",
    type: "text",
    label: "State",
    id: "s-state",
    errorKey: "address.state",
    section: "address",
    maxLength: 80,
    autoComplete: "address-level1",
  },
  addrPincode: {
    kind: "input",
    type: "tel",
    inputMode: "numeric",
    label: "Pincode",
    id: "s-pin",
    errorKey: "address.pincode",
    section: "address",
    maxLength: 6,
    autoComplete: "postal-code",
  },
};

export const PROFILE_FIELD_NAMES = Object.keys(PROFILE_FIELD_META) as ProfileFieldName[];
