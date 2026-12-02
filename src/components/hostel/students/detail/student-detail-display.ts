import { AlertTriangle, Clock, Hourglass, ShieldCheck, type LucideIcon } from "lucide-react";

import type { KycDocRow } from "@/lib/student-detail";
import type { StudentDetailArea } from "@/lib/student-detail-access";
import type { SemanticTone } from "@/lib/utils";
import { usePropertyStore } from "@/stores/property-store";

/** Non-component helpers shared by the student detail workspace. */

/** Card class shared by every card on the profile (same as the Students workspace). */
export const DETAIL_CARD = "rounded-2xl border-border/80 shadow-card-ambient";

export interface KycSummary {
  verified: number;
  total: number;
  label: string;
  icon: LucideIcon;
  tone: SemanticTone;
}

/** Same states KycStatus shows, condensed for a pill / KPI tile. */
export function summarizeKyc(docs: KycDocRow[]): KycSummary {
  const total = docs.length;
  const verified = docs.filter((d) => d.verification_status === "VERIFIED").length;
  if (total === 0) return { verified, total, label: "KYC pending", icon: Clock, tone: "warning" };
  if (docs.some((d) => d.verification_status === "REJECTED")) {
    return { verified, total, label: "KYC rejected", icon: AlertTriangle, tone: "destructive" };
  }
  if (verified === total) {
    return { verified, total, label: "KYC verified", icon: ShieldCheck, tone: "success" };
  }
  return { verified, total, label: "KYC in review", icon: Hourglass, tone: "info" };
}

/**
 * Admin pages pick their property from the property store. Following a link
 * from a student's profile to a property-scoped admin page (allocations,
 * finance, complaints, attendance) first points that store at the student's
 * property so the page opens on the right one. No-op for Warden / Accountant,
 * whose pages resolve their own assigned property.
 */
export function useOpenOnStudentProperty(area: StudentDetailArea, propertyId: string) {
  const setActivePropertyId = usePropertyStore((s) => s.setActivePropertyId);
  return area === "admin" ? () => setActivePropertyId(propertyId) : undefined;
}

/** "MALE" → "Male", "BANK_TRANSFER" → "Bank transfer". */
export function titleCase(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.replace(/_/g, " ").toLowerCase();
  return v.charAt(0).toUpperCase() + v.slice(1);
}
