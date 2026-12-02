import { useId } from "react";
import { AlertCircle, Files, FileText, Loader2, RotateCcw } from "lucide-react";

import { TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { kycDocumentLabel } from "@/schemas/student";
import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";
import { kycOverallView } from "./kyc-status";

export interface KycStatusCardProps {
  kyc: StudentProfileModel["kyc"];
  /** The documents query has data (possibly from cache after a failed refetch). */
  hasData: boolean;
}

function documentCountLabel(count: number): string {
  return count === 1 ? "1 document" : `${count} documents`;
}

/**
 * Overall KYC state (the original page's "KYC Documents" card + its
 * KycOverallBadge) as a profile section card: shield tile, status pill and a
 * data strip. Loading shows a skeleton; a failed first load shows Retry; a
 * failed background refresh keeps the cached status and adds a Retry notice.
 */
export function KycStatusCard({ kyc, hasData }: KycStatusCardProps) {
  const titleId = useId();

  if (kyc.isLoading) {
    return (
      <section aria-labelledby={titleId} className={cn(softCardClasses, "p-3 sm:p-4")}>
        <h2 id={titleId} className="sr-only">
          KYC verification
        </h2>
        <div className="flex min-h-12 items-center gap-3">
          <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3.5 w-56 max-w-full" />
          </div>
        </div>
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading KYC status…
        </p>
      </section>
    );
  }

  if (kyc.isError && !hasData) {
    return (
      <section
        aria-labelledby={titleId}
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-3 sm:p-4"
      >
        <h2 id={titleId} className="sr-only">
          KYC verification
        </h2>
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Could not load KYC status.
        </p>
        <Button type="button" variant="outline" className="min-h-10" onClick={kyc.retry}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Retry
        </Button>
      </section>
    );
  }

  const view = kycOverallView(kyc.overall);
  // Newest first (the query orders by created_at desc).
  const latest = kyc.docs[0];

  return (
    <>
      <ProfileSectionCard
        icon={view.tileIcon}
        tone={view.tone}
        title="KYC verification"
        summary={view.description}
        badge={
          <TonePill tone={view.tone} icon={view.icon}>
            <span className="sr-only">Status: </span>
            {view.label}
          </TonePill>
        }
        cells={[
          { icon: view.icon, label: "Status", value: view.label },
          { icon: Files, label: "Submitted", value: documentCountLabel(kyc.docs.length) },
          {
            icon: FileText,
            label: "Latest document",
            value: latest ? kycDocumentLabel(latest.document_type) : undefined,
          },
        ]}
      />
      {kyc.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-3">
          <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Could not refresh KYC status — showing the last known details.
          </p>
          <Button type="button" variant="outline" className="min-h-10" onClick={kyc.retry}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Retry
          </Button>
        </div>
      ) : null}
    </>
  );
}
