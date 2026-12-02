/**
 * Display helpers for the Indian mobile numbers stored on the profile
 * (students.phone, profiles.emergency_contact_number). Stored values may be
 * "9876543210", "919876543210" or "+919876543210" — the same shapes
 * `indianMobileSchema` accepts — so they are normalised for display only;
 * nothing here is written back.
 */
const INDIAN_MOBILE_DIGITS_RE = /^(?:91)?([6-9]\d{9})$/;

function indianMobileDigits(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const match = INDIAN_MOBILE_DIGITS_RE.exec(digits);
  return match?.[1] ?? null;
}

/** "+91 98765 43210"; unrecognised values are returned trimmed; empty -> null. */
export function formatIndianMobile(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const digits = indianMobileDigits(trimmed);
  return digits ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}` : trimmed;
}

/** `tel:` href ("tel:+919876543210"), or null when the value is not a dialable number. */
export function telHref(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const digits = indianMobileDigits(trimmed);
  if (digits) return `tel:+91${digits}`;
  const dialable = trimmed.replace(/[^\d+]/g, "");
  return /^\+?\d{3,15}$/.test(dialable) ? `tel:${dialable}` : null;
}
