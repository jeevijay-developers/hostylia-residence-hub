import { useId, type Ref } from "react";
import { AlertTriangle, FileUp, Lock } from "lucide-react";

import { KycUploadForm } from "@/components/students/KycUploadForm";
import { IconTile, softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";
import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";
import { kycAcceptedTypesLabel } from "./kyc-status";

export interface KycUploadSectionProps {
  kyc: StudentProfileModel["kyc"];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Lets "Re-upload" scroll to / focus this section. */
  ref?: Ref<HTMLDivElement>;
}

/**
 * Upload flow (the original page's KYC dialog footer) as a profile section card:
 * the rejected notice + KycUploadForm while an upload is possible, the
 * read-only note for students who cannot edit, and nothing once a document is
 * pending or verified (the status card already says "submitted"; the form
 * would only show its locked "Completed" box).
 */
export function KycUploadSection({ kyc, isOpen, onOpenChange, ref }: KycUploadSectionProps) {
  const titleId = useId();

  if (!kyc.canUpload) {
    return (
      <section
        aria-labelledby={titleId}
        className={cn(softCardClasses, "flex min-h-12 items-center gap-3 p-3 sm:p-4")}
      >
        <IconTile icon={Lock} tone="muted" size="md" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="truncate text-base font-semibold text-foreground">
            Upload document
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            You have read-only access to KYC documents.
          </p>
        </div>
      </section>
    );
  }

  // Same rule as KycUploadForm's `isSubmitted` lock.
  if (!kyc.canReupload) return null;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="scroll-mt-24 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ProfileSectionCard
        icon={FileUp}
        title="Upload document"
        summary={`One document is enough: ${kycAcceptedTypesLabel()}`}
        isOpen={isOpen}
        onOpenChange={onOpenChange}
      >
        {kyc.hasRejected ? (
          <p className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Your last submission was rejected — please upload again.
          </p>
        ) : null}
        {/* KycUploadForm (shared, not editable here) draws its own bordered card;
            flatten it so the section card is the only card (no card-in-card). */}
        <div className="*:rounded-none *:border-0 *:bg-transparent *:p-0">
          <KycUploadForm key={kyc.uploadFormKey} {...kyc.uploadFormProps} />
        </div>
      </ProfileSectionCard>
    </div>
  );
}
