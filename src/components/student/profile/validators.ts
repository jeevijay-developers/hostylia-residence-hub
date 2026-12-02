import { emailSchema, fullNameSchema, indianMobileSchema } from "@/schemas/auth";
import { pincodeSchema } from "@/schemas/profile";
import { MAX_STUDENT_AGE_YEARS, MIN_STUDENT_AGE_YEARS } from "@/schemas/student";

// ─── Field-level validators (shared by blur and submit) ──────────────────────
// Moved verbatim from the original student profile page. They reuse the same
// shared schemas the rest of the app already validates these field *types*
// with (fullNameSchema/indianMobileSchema from signup and the staff student
// form, pincodeSchema) — not a new rule invented for this page, just applied
// earlier (typing/blur) than submit.
const PLACE_NAME_REGEX = /^\p{L}[\p{L}\s.'-]*$/u;

export function requiredNameError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return "Enter your full name";
  return fullNameSchema.safeParse(trimmed).success
    ? null
    : "Please enter a valid name. Numbers are not allowed.";
}

/** Optional name-type field (Emergency Contact Name) — empty is valid, never
 * flagged before the student has entered anything. */
export function optionalNameError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return fullNameSchema.safeParse(trimmed).success
    ? null
    : "Please enter a valid name. Numbers are not allowed.";
}

/** City/State — same "no digits/stray symbols" intent as a name field, but
 * deliberately not reusing fullNameSchema's own length bounds (a 2-char
 * minimum doesn't fit every real place name) — character class only. */
export function placeNameError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return PLACE_NAME_REGEX.test(trimmed) ? null : "Please enter a valid name using letters only.";
}

export function mobileNumberError(value: string, required: boolean): string | null {
  const trimmed = value.trim();
  if (!trimmed) return required ? "Enter your mobile number" : null;
  return indianMobileSchema.safeParse(trimmed).success
    ? null
    : "Please enter a valid 10-digit mobile number.";
}

export function pincodeFieldError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return pincodeSchema.safeParse(trimmed).success ? null : "Please enter a valid 6-digit pincode.";
}

export function emailFieldError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = emailSchema.safeParse(trimmed);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "Enter a valid email address");
}

/** Institute/Course names legitimately contain digits sometimes ("B.Tech",
 * "Class 10", "IIT-7") — unlike a name field, so this doesn't strip digits
 * or require letters-only. It only catches a value that's *nothing but*
 * digits, which is never a real institute or course name. Academic Year is
 * deliberately exempt — "2024" or "2023-24" is the normal, correct value. */
export function notPurelyNumericError(value: string, label: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? `Please enter a valid ${label}.` : null;
}

/** Same rule studentSelfProfileSchema's date_of_birth already enforces at
 * submit (not in the future, a plausible student age) — checked live too. */
export function dobFieldError(value: string): string | null {
  if (!value) return null;
  const dob = new Date(value);
  if (Number.isNaN(dob.getTime())) return "Enter a valid date of birth";
  if (dob > new Date()) return "Date of birth cannot be in the future";
  const ageYears = (Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (ageYears < MIN_STUDENT_AGE_YEARS || ageYears > MAX_STUDENT_AGE_YEARS) {
    return "Enter a valid date of birth";
  }
  return null;
}

/** Character-type check for name-type fields — the character is allowed to
 * be typed (nothing is stripped), this just flags it immediately with a
 * message naming what's wrong. */
export function nameCharError(value: string): string | null {
  if (!value) return null;
  if (/\d/.test(value)) return "Numbers are not allowed in this field.";
  if (!/^[\p{L}\s.'-]*$/u.test(value)) return "Special characters are not allowed in this field.";
  return null;
}

/** Character-type check for digits-only fields (phone/pincode) — same idea
 * as nameCharError, for the opposite direction. */
export function digitsOnlyCharError(value: string): string | null {
  if (!value) return null;
  if (/[a-zA-Z]/.test(value)) return "Letters are not allowed. Enter numbers only.";
  if (!/^\d*$/.test(value)) return "Special characters are not allowed. Enter numbers only.";
  return null;
}
