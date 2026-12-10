import { useState, type KeyboardEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  ImageOff,
  Images,
  Loader2,
  RotateCw,
} from "lucide-react";
import { toast } from "sonner";

import { formatShortDateTime } from "@/components/student/complaints/complaint-format";
import {
  formatFileSize,
  signComplaintAttachmentDownload,
} from "@/components/student/complaints/details/queries";
import {
  useComplaintAttachmentUrl,
  useComplaintAttachments,
  type ComplaintAttachment,
} from "@/components/student/complaints/queries";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { getErrorMessage } from "@/lib/utils";

/**
 * Photos filed with a complaint, for the staff complaint sheet (admin + warden).
 *
 * Reads `documents` (owner_type COMPLAINT) under the staff member's own session
 * ("documents admin all" / "documents warden read") and signs 300 s URLs against
 * the `complaint-media` bucket via the existing "complaint-media staff read"
 * storage policy. Same hooks as the student detail page, so the URL cache and
 * re-sign-before-expiry behaviour are shared. Storage paths never reach the UI.
 */
export function ComplaintPhotoGallery({ complaintId }: { complaintId: string }) {
  const attachmentsQ = useComplaintAttachments(complaintId);
  const items = attachmentsQ.data ?? [];
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <section aria-labelledby={`complaint-photos-${complaintId}`} className="space-y-2">
      <h3
        id={`complaint-photos-${complaintId}`}
        className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
      >
        <Images className="h-4 w-4" aria-hidden="true" />
        Photos{attachmentsQ.isSuccess ? ` (${items.length})` : ""}
      </h3>

      {attachmentsQ.isPending ? (
        <div className="grid grid-cols-3 gap-2" aria-busy="true" aria-label="Loading photos">
          {[0, 1, 2].map((n) => (
            <Skeleton key={n} className="aspect-square w-full rounded-lg" />
          ))}
        </div>
      ) : attachmentsQ.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 p-3 text-sm text-muted-foreground">
          <p className="flex items-center gap-1.5">
            <ImageOff className="h-4 w-4" aria-hidden="true" />
            Couldn't load the photos.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void attachmentsQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="flex items-center gap-1.5 rounded-xl border border-dashed border-border/80 p-3 text-sm text-muted-foreground">
          <ImageOff className="h-4 w-4" aria-hidden="true" />
          No photos attached.
        </p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {items.map((item, index) => (
            <li key={item.id}>
              <PhotoThumbnail
                attachment={item}
                position={index + 1}
                total={items.length}
                onOpen={() => setOpenIndex(index)}
              />
            </li>
          ))}
        </ul>
      )}

      {openIndex != null && items.length > 0 ? (
        <PhotoLightbox
          items={items}
          index={Math.min(openIndex, items.length - 1)}
          onIndexChange={setOpenIndex}
          onClose={() => setOpenIndex(null)}
        />
      ) : null}
    </section>
  );
}

function attachmentName(a: ComplaintAttachment, isImage: boolean): string {
  return a.original_filename?.trim() || (isImage ? "Photo" : "Attachment");
}

function isImageAttachment(a: ComplaintAttachment): boolean {
  return a.mime_type?.startsWith("image/") ?? false;
}

function PhotoThumbnail({
  attachment,
  position,
  total,
  onOpen,
}: {
  attachment: ComplaintAttachment;
  position: number;
  total: number;
  onOpen: () => void;
}) {
  const isImage = isImageAttachment(attachment);
  const urlQ = useComplaintAttachmentUrl(attachment.id, isImage);
  const [hasImageError, setHasImageError] = useState(false);
  const [hasRetried, setHasRetried] = useState(false);
  const name = attachmentName(attachment, isImage);
  const url = urlQ.data;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${name} (${position} of ${total})`}
      className="group relative grid aspect-square w-full place-items-center overflow-hidden rounded-lg border border-border bg-muted text-muted-foreground transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {isImage && url && !hasImageError ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
          onError={() => {
            // The signed URL may have expired: sign once more before giving up.
            if (!hasRetried) {
              setHasRetried(true);
              void urlQ.refetch();
            } else {
              setHasImageError(true);
            }
          }}
        />
      ) : isImage && !hasImageError && !urlQ.isError ? (
        <Skeleton className="h-full w-full rounded-none" />
      ) : isImage ? (
        <ImageOff className="h-6 w-6" aria-hidden="true" />
      ) : (
        <FileText className="h-6 w-6" aria-hidden="true" />
      )}
    </button>
  );
}

function PhotoLightbox({
  items,
  index,
  onIndexChange,
  onClose,
}: {
  items: ComplaintAttachment[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const current = items[index];
  const isImage = current ? isImageAttachment(current) : false;
  const urlQ = useComplaintAttachmentUrl(current?.id, isImage);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const hasMany = items.length > 1;

  if (!current) return null;
  const name = attachmentName(current, isImage);
  const meta = [formatFileSize(current.size_bytes), formatShortDateTime(current.created_at)]
    .filter(Boolean)
    .join(" · ");
  const hasImageError = failedId === current.id;

  const go = (delta: number) => {
    if (!hasMany) return;
    onIndexChange((index + delta + items.length) % items.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      go(1);
    }
  };

  const download = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      const signedUrl = await signComplaintAttachmentDownload(current.id, name);
      const a = document.createElement("a");
      a.href = signedUrl;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(getErrorMessage(e, "Could not download this file. Try again."));
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[95vh] sm:max-w-4xl" onKeyDown={onKeyDown}>
        <DialogHeader className="pr-6">
          <DialogTitle className="break-all text-base">{name}</DialogTitle>
          <DialogDescription className="tabular-nums">
            {hasMany ? `${index + 1} of ${items.length}` : null}
            {hasMany && meta ? " · " : null}
            {meta}
          </DialogDescription>
        </DialogHeader>

        <div className="relative grid min-h-[40vh] place-items-center overflow-hidden rounded-lg bg-muted">
          {!isImage ? (
            <div className="flex flex-col items-center gap-2 p-6 text-sm text-muted-foreground">
              <FileText className="h-8 w-8" aria-hidden="true" />
              No preview for this file. Use Download to open it.
            </div>
          ) : urlQ.data && !hasImageError ? (
            <img
              key={current.id}
              src={urlQ.data}
              alt={`Complaint photo: ${name}`}
              decoding="async"
              className="max-h-[70vh] w-full object-contain"
              onError={() => setFailedId(current.id)}
            />
          ) : urlQ.isPending && !hasImageError ? (
            <Loader2
              className="h-6 w-6 animate-spin text-muted-foreground"
              aria-label="Loading photo"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 p-6 text-sm text-muted-foreground">
              <ImageOff className="h-8 w-8" aria-hidden="true" />
              <p>Couldn't load this photo.</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFailedId(null);
                  void urlQ.refetch();
                }}
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                Try again
              </Button>
            </div>
          )}

          {hasMany ? (
            <>
              <Button
                type="button"
                size="icon"
                variant="secondary"
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full shadow-md"
                aria-label="Previous photo"
                onClick={() => go(-1)}
              >
                <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="icon"
                variant="secondary"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full shadow-md"
                aria-label="Next photo"
                onClick={() => go(1)}
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </Button>
            </>
          ) : null}
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isDownloading}
            aria-busy={isDownloading || undefined}
            onClick={() => void download()}
          >
            {isDownloading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            Download
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
