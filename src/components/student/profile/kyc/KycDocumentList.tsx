import { FileText, Files, Upload } from "lucide-react";

import { IconTile, TonePill } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { kycDocumentLabel } from "@/schemas/student";
import { kycDocStatusPresentation } from "../format";
import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentKycDoc } from "../use-student-profile";

export interface KycDocumentListProps {
  docs: ReadonlyArray<StudentKycDoc>;
  /** Show "Re-upload" on rejected rows (canUpload && canReupload, as before). */
  canReuploadRejected: boolean;
  /** Called with the rejected row's document type. */
  onReupload: (documentType: string) => void;
}

function listSummary(docs: ReadonlyArray<StudentKycDoc>): string {
  if (docs.length === 0) return "No documents submitted yet";
  const count = docs.length === 1 ? "1 document" : `${docs.length} documents`;
  const rejected = docs.filter((d) => d.verification_status === "REJECTED").length;
  return rejected > 0 ? `${count}, ${rejected} rejected` : count;
}

/**
 * Submitted documents (the original page's KYC dialog list) as a profile
 * section card: type, status pill (colour + icon + text), rejection reason, and
 * "Re-upload" for rejected rows. Opens by default when there is something to see.
 */
export function KycDocumentList({ docs, canReuploadRejected, onReupload }: KycDocumentListProps) {
  return (
    <ProfileSectionCard
      icon={Files}
      tone="info"
      title="Submitted documents"
      summary={listSummary(docs)}
      isDefaultOpen={docs.length > 0}
    >
      {docs.length === 0 ? (
        <div className="flex items-center gap-3 rounded-xl border border-dashed border-border p-3">
          <IconTile icon={FileText} tone="muted" size="sm" />
          <p className="text-sm text-muted-foreground">No documents submitted yet</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {docs.map((doc) => {
            const status = kycDocStatusPresentation(doc.verification_status);
            const isRejected = doc.verification_status === "REJECTED";
            const label = kycDocumentLabel(doc.document_type);
            return (
              <li
                key={doc.id}
                className={cn(
                  "rounded-xl border p-3",
                  isRejected
                    ? "border-destructive/20 bg-destructive/5"
                    : "border-border/60 bg-muted/40",
                )}
              >
                <div className="flex items-start gap-3">
                  <IconTile icon={FileText} tone={isRejected ? "danger" : "primary"} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <p className="text-sm font-semibold text-foreground">{label}</p>
                      <TonePill tone={status.tone} icon={status.icon}>
                        <span className="sr-only">Status: </span>
                        {status.label}
                      </TonePill>
                    </div>
                    {doc.original_filename ? (
                      <p
                        className="mt-0.5 truncate text-xs text-muted-foreground"
                        title={doc.original_filename}
                      >
                        {doc.original_filename}
                      </p>
                    ) : null}
                    {isRejected ? (
                      <p className="mt-1 text-xs text-destructive">
                        Reason: {doc.rejection_reason?.trim() || "Not specified"}
                      </p>
                    ) : null}
                  </div>
                </div>
                {isRejected && canReuploadRejected ? (
                  <div className="mt-3 flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-10"
                      onClick={() => onReupload(doc.document_type)}
                      aria-label={`Re-upload ${label}`}
                    >
                      <Upload className="h-4 w-4" aria-hidden="true" /> Re-upload
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </ProfileSectionCard>
  );
}
