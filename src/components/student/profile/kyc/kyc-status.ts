import {
  ShieldAlert,
  ShieldCheck,
  ShieldEllipsis,
  ShieldQuestion,
  type LucideIcon,
} from "lucide-react";

import { kycDocumentLabel, kycDocumentTypeEnum } from "@/schemas/student";
import {
  kycOverallPresentation,
  type KycOverallStatus,
  type ProfileStatusPresentation,
} from "../format";

export interface KycOverallView extends ProfileStatusPresentation {
  /** Shield icon for the summary card's icon tile. */
  tileIcon: LucideIcon;
  /** One-line explanation under the card title. */
  description: string;
}

/** Card-only extras; label / tone / pill icon come from format.ts (one source). */
const OVERALL_EXTRAS: Record<KycOverallStatus, Pick<KycOverallView, "tileIcon" | "description">> = {
  rejected: {
    tileIcon: ShieldAlert,
    description: "Your hostel could not verify the document you submitted.",
  },
  verified: {
    tileIcon: ShieldCheck,
    description: "Your KYC document has been submitted and verified.",
  },
  pending: {
    tileIcon: ShieldEllipsis,
    description: "Your KYC document has been submitted and is waiting for review.",
  },
  none: {
    tileIcon: ShieldQuestion,
    description: "You have not submitted a KYC document yet.",
  },
};

/**
 * Overall KYC state — `kycOverallPresentation` (same rule and icons as the
 * original page's KycOverallBadge) plus the card's tile icon and description.
 */
export function kycOverallView(status: KycOverallStatus): KycOverallView {
  return { ...kycOverallPresentation(status), ...OVERALL_EXTRAS[status] };
}

/** "Aadhaar, College ID, Photo or Other document" — the types the form accepts. */
export function kycAcceptedTypesLabel(): string {
  const labels = kycDocumentTypeEnum.options.map(kycDocumentLabel);
  if (labels.length <= 1) return labels.join("");
  return `${labels.slice(0, -1).join(", ")} or ${labels[labels.length - 1]}`;
}
