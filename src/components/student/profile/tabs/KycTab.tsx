import { useRef, useState } from "react";

import { KycDocumentList } from "../kyc/KycDocumentList";
import { KycStatusCard } from "../kyc/KycStatusCard";
import { KycUploadSection } from "../kyc/KycUploadSection";
import type { StudentProfileModel } from "../use-student-profile";

export interface KycTabProps {
  model: StudentProfileModel;
}

/**
 * "KYC" tab, in the same chevron section-card style as the other tabs: overall
 * status, submitted documents (status pill + rejection reason + Re-upload),
 * then the upload flow. Replaces the original page's "KYC Documents" card +
 * dialog; all state (query, realtime channel, re-upload type, KycUploadForm
 * props) comes from `model.kyc` unchanged.
 */
export function KycTab({ model }: KycTabProps) {
  const { kyc } = model;
  const uploadRef = useRef<HTMLDivElement>(null);
  const [isUploadOpen, setUploadOpen] = useState(true);

  // TanStack Query v5 sets `isError` when a background refetch fails but keeps
  // the cached data. Realtime approve/reject events and `onUploaded` trigger
  // such refetches, so gate on "has data" — not on the error flag — or a failed
  // refresh would unmount KycUploadForm mid-upload (losing the picked file and
  // stopping the camera).
  const { hasData } = kyc;
  const isReady = !kyc.isLoading && (!kyc.isError || hasData);

  const handleReupload = (documentType: string) => {
    kyc.setReuploadType(documentType);
    setUploadOpen(true);
    // The form re-mounts with the rejected type preselected; bring it into view.
    requestAnimationFrame(() => {
      const el = uploadRef.current;
      if (!el) return;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      el.focus({ preventScroll: true });
    });
  };

  return (
    <>
      <KycStatusCard kyc={kyc} hasData={hasData} />
      {/* Like the original page, the list and upload form only appear once the
          documents have loaded, so the form never opens on an empty list. */}
      {isReady ? (
        <>
          <KycDocumentList
            docs={kyc.docs}
            canReuploadRejected={kyc.canUpload && kyc.canReupload}
            onReupload={handleReupload}
          />
          <KycUploadSection
            kyc={kyc}
            isOpen={isUploadOpen}
            onOpenChange={setUploadOpen}
            ref={uploadRef}
          />
        </>
      ) : null}
    </>
  );
}
