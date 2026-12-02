import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  CheckCircle2,
  CircleHelp,
  Clock,
  DoorOpen,
  FileText,
  Hourglass,
  LogOut,
  MinusCircle,
  XCircle,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";

/** Status presentation: always colour (tone) + icon + text together. */
export interface ProfileStatusPresentation {
  label: string;
  tone: StudentTone;
  icon: LucideIcon;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * "12 Aug 2004" (en-IN). Date-only values (`date_of_birth`) are read as a
 * local calendar date so the day never shifts in timezones west of UTC.
 */
export function formatProfileDate(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const m = DATE_ONLY_RE.exec(value);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** "12 Aug 2026, 9:41 am" (en-IN) — last sign-in time. */
export function formatProfileDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

export function genderLabel(gender: string | null | undefined): string | undefined {
  if (gender === "MALE") return "Male";
  if (gender === "FEMALE") return "Female";
  if (gender === "OTHER") return "Other";
  return gender ?? undefined;
}

export interface ProfileAddress {
  line1: string;
  city: string;
  state: string;
  pincode: string;
}

/** `profiles.address` jsonb ({ line1, city, state, pincode }) — null when absent. */
export function parseProfileAddress(value: unknown): ProfileAddress | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const read = (key: string): string => {
    const v: unknown = (value as Record<string, unknown>)[key];
    return typeof v === "string" ? v : "";
  };
  return {
    line1: read("line1"),
    city: read("city"),
    state: read("state"),
    pincode: read("pincode"),
  };
}

/** "line1, city, state, pincode" with empty parts dropped; null when nothing is set. */
export function formatProfileAddress(addr: ProfileAddress | null): string | null {
  if (!addr) return null;
  return [addr.line1, addr.city, addr.state, addr.pincode].filter(Boolean).join(", ") || null;
}

/** "NOTICE_GIVEN" -> "Notice given". */
function humaniseCode(code: string): string {
  const words = code.toLowerCase().replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : code;
}

/**
 * students.status (students_status_check: APPLICANT, VERIFIED, ACTIVE,
 * NOTICE_GIVEN, MOVED_OUT, ARCHIVED, REJECTED).
 */
export function studentStatusPresentation(status: string): ProfileStatusPresentation {
  switch (status) {
    case "ACTIVE":
      return { label: "Active", tone: "success", icon: CheckCircle2 };
    case "APPLICANT":
      return { label: "Applicant", tone: "info", icon: Hourglass };
    case "VERIFIED":
      return { label: "Verified", tone: "info", icon: BadgeCheck };
    case "NOTICE_GIVEN":
      return { label: "Notice given", tone: "warning", icon: LogOut };
    case "MOVED_OUT":
      return { label: "Moved out", tone: "muted", icon: DoorOpen };
    case "ARCHIVED":
      return { label: "Archived", tone: "muted", icon: Archive };
    case "REJECTED":
      return { label: "Rejected", tone: "danger", icon: XCircle };
    default:
      return { label: humaniseCode(status), tone: "muted", icon: CircleHelp };
  }
}

export type KycOverallStatus = "none" | "rejected" | "verified" | "pending";

/** Same rule as the original page's KycOverallBadge. */
export function kycOverallStatus(
  docs: ReadonlyArray<{ verification_status: string }>,
): KycOverallStatus {
  if (docs.length === 0) return "none";
  if (docs.some((d) => d.verification_status === "REJECTED")) return "rejected";
  if (docs.every((d) => d.verification_status === "VERIFIED")) return "verified";
  return "pending";
}

export function kycOverallPresentation(status: KycOverallStatus): ProfileStatusPresentation {
  switch (status) {
    case "rejected":
      return { label: "Rejected", tone: "danger", icon: AlertTriangle };
    case "verified":
      return { label: "Verified", tone: "success", icon: CheckCircle2 };
    case "pending":
      return { label: "Pending", tone: "warning", icon: Clock };
    case "none":
      return { label: "Not submitted", tone: "muted", icon: FileText };
  }
}

/** documents.verification_status (NOT_REQUIRED, PENDING, VERIFIED, REJECTED). */
export function kycDocStatusPresentation(status: string): ProfileStatusPresentation {
  switch (status) {
    case "REJECTED":
      return { label: "Rejected", tone: "danger", icon: AlertTriangle };
    case "VERIFIED":
      return { label: "Verified", tone: "success", icon: CheckCircle2 };
    case "NOT_REQUIRED":
      return { label: "Not required", tone: "muted", icon: MinusCircle };
    case "PENDING":
      return { label: "Pending", tone: "warning", icon: Clock };
    default:
      return { label: humaniseCode(status), tone: "warning", icon: Clock };
  }
}

// Document-type labels come from `kycDocumentLabel` in src/schemas/student.ts.
