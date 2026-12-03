import { useState } from "react";
import { toast } from "sonner";

import { getErrorMessage } from "@/lib/utils";

// The PDF library (jsPDF + autotable, ~130 KB gzipped) loads on the first download, not with the
// page: the finance pages render without it and most visits never download a PDF.
const downloadReceiptPdf = async (id: string) =>
  (await import("@/lib/finance-pdf")).downloadReceiptPdf(id);
const downloadInvoicePdf = async (id: string) =>
  (await import("@/lib/finance-pdf")).downloadInvoicePdf(id);

/**
 * One in-flight download at a time per hook; `downloadingId` drives the
 * button spinner. PDFs are rendered in the browser from RLS-scoped rows, so a
 * receipt exists as soon as the payment does (no Edge Function / storage wait).
 */
function useDownloader(run: (id: string) => Promise<void>, fallback: string) {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  /** `errorMessage` overrides the toast text (e.g. a translated string); default is the server message. */
  const download = async (id: string, errorMessage?: string) => {
    if (downloadingId) return;
    setDownloadingId(id);
    try {
      await run(id);
    } catch (e) {
      toast.error(errorMessage ?? getErrorMessage(e, fallback));
    } finally {
      setDownloadingId(null);
    }
  };
  return { downloadingId, download };
}

/** Payment receipt PDF (successful / refunded payments). */
export function useReceiptDownload() {
  return useDownloader(downloadReceiptPdf, "Could not download the receipt");
}

/** Invoice PDF. */
export function useInvoicePdfDownload() {
  return useDownloader(downloadInvoicePdf, "Could not download the invoice");
}
