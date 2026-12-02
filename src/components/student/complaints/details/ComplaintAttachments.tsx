import { useEffect, useRef, useState } from "react";
import { Download, FileText, ImageOff, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";

import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, getErrorMessage } from "@/lib/utils";
import { formatShortDateTime } from "../complaint-format";
import {
  useComplaintAttachmentUrl,
  useComplaintAttachments,
  type ComplaintAttachment,
} from "../queries";
import { formatFileSize, signComplaintAttachmentDownload } from "./queries";

/**
 * "Attachments (n)": photos/documents filed with the complaint. Hidden
 * entirely when there are none. Image rows sign a short-lived thumbnail URL
 * only once they scroll into view; Download always signs a fresh URL on tap
 * (Content-Disposition: attachment), so it never hits an expired link.
 */
export function ComplaintAttachments({ complaintId }: { complaintId: string }) {
  const attachmentsQ = useComplaintAttachments(complaintId);
  const items = attachmentsQ.data ?? [];

  if (attachmentsQ.isSuccess && items.length === 0) return null;

  return (
    <section
      aria-labelledby="complaint-attachments-heading"
      className={cn(softCardClasses, "p-5 sm:p-6")}
    >
      <h2
        id="complaint-attachments-heading"
        className="font-display text-lg font-bold tracking-tight text-foreground"
      >
        Attachments{attachmentsQ.isSuccess ? ` (${items.length})` : ""}
      </h2>

      {attachmentsQ.isPending ? (
        <div className="mt-4 flex items-center gap-4" aria-busy="true">
          <Skeleton className="h-16 w-20 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        </div>
      ) : attachmentsQ.isError ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <p>We couldn't load the attachments.</p>
          <Button type="button" variant="outline" onClick={() => void attachmentsQ.refetch()}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {items.map((item) => (
            <AttachmentRow key={item.id} attachment={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function useIsVisible<T extends Element>() {
  const ref = useRef<T>(null);
  const [isVisible, setIsVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || isVisible) return;
    if (typeof IntersectionObserver === "undefined") {
      setIsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setIsVisible(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);
  return { ref, isVisible };
}

function AttachmentRow({ attachment }: { attachment: ComplaintAttachment }) {
  const { ref, isVisible } = useIsVisible<HTMLLIElement>();
  const isImage = attachment.mime_type?.startsWith("image/") ?? false;
  // The cached signed URL is only used for the thumbnail; Download signs its own.
  const urlQ = useComplaintAttachmentUrl(attachment.id, isVisible && isImage);
  const [hasImageError, setHasImageError] = useState(false);
  const [hasRetriedImage, setHasRetriedImage] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const name = attachment.original_filename?.trim() || (isImage ? "Photo" : "Attachment");
  const size = formatFileSize(attachment.size_bytes);
  const url = urlQ.data;

  const download = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      const signedUrl = await signComplaintAttachmentDownload(attachment.id, name);
      // Same-tab navigation to an attachment response downloads without leaving
      // the page (and is not popup-blocked after the await, unlike a new tab).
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
    <li ref={ref} className="flex items-center gap-4">
      <span className="grid h-16 w-20 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-muted text-muted-foreground">
        {isImage && url && !hasImageError ? (
          <img
            src={url}
            alt={`Attached photo: ${name}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
            onError={() => {
              // A signed URL may have expired (e.g. the image was evicted and
              // re-requested): sign a fresh one once before giving up.
              if (!hasRetriedImage) {
                setHasRetriedImage(true);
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
      </span>

      <div className="min-w-0 flex-1">
        <p className="break-all text-sm font-semibold text-foreground sm:text-base">{name}</p>
        <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
          {[size, formatShortDateTime(attachment.created_at)].filter(Boolean).join(" · ")}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {isImage && urlQ.isError && !url ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="rounded-xl [&_svg]:size-5"
            aria-label={`Retry loading the preview of ${name}`}
            onClick={() => {
              setHasImageError(false);
              setHasRetriedImage(false);
              void urlQ.refetch();
            }}
          >
            <RotateCw aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="rounded-xl border-primary/20 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary [&_svg]:size-5"
          aria-label={isDownloading ? `Preparing ${name}` : `Download ${name}`}
          aria-busy={isDownloading || undefined}
          disabled={isDownloading}
          onClick={() => void download()}
        >
          {isDownloading ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Download aria-hidden="true" />
          )}
        </Button>
      </div>
    </li>
  );
}
