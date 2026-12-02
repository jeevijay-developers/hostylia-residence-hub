import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { complaintKeys, isValidComplaintId } from "../queries";

/**
 * `reopened_at` is on the complaints table but not in v_complaints_feed, so the
 * details timeline reads it separately (RLS: complaints student self read).
 * Keyed under the detail key, so every ["complaints"] / detail invalidation
 * (realtime, reopen, rate) refreshes it as well.
 */
export function useComplaintReopenedAt(complaintId: string) {
  return useQuery({
    queryKey: [...complaintKeys.detail(complaintId), "reopened-at"] as const,
    enabled: isValidComplaintId(complaintId),
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabase
        .from("complaints")
        .select("reopened_at")
        .eq("id", complaintId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.reopened_at ?? null;
    },
  });
}

/**
 * Bed code for the complaint's location row. RLS ("beds student self read")
 * only returns beds from the student's own allocations; anything else -> null
 * and the row simply leaves the bed out.
 */
export function useComplaintBedCode(bedId: string | null | undefined) {
  return useQuery({
    queryKey: ["complaint-bed-code", bedId ?? ""] as const,
    enabled: !!bedId,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<string | null> => {
      if (!bedId) return null;
      const { data, error } = await supabase
        .from("beds")
        .select("code")
        .eq("id", bedId)
        .maybeSingle();
      if (error) return null;
      return data?.code?.trim() || null;
    },
  });
}

/** The signed-in user's id, to tell "my" chat bubbles from the hostel team's. */
export function useAuthUserId() {
  return useQuery({
    queryKey: ["auth-user-id"] as const,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string | null> => {
      const { data } = await supabase.auth.getUser();
      return data.user?.id ?? null;
    },
  });
}

const DOWNLOAD_URL_SECONDS = 60;

/**
 * Signs a fresh, short-lived download URL for one complaint attachment at the
 * moment the student taps Download (so it can never be an expired URL). The
 * `download` option makes storage send `Content-Disposition: attachment`,
 * which browsers honour even though the URL is cross-origin. documents +
 * complaint-media RLS apply (the student's own session).
 */
export async function signComplaintAttachmentDownload(
  documentId: string,
  filename: string,
): Promise<string> {
  const { data: doc, error } = await supabase
    .from("documents")
    .select("storage_bucket, storage_path")
    .eq("id", documentId)
    .eq("owner_type", "COMPLAINT")
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error("Could not prepare this download. Try again.");
  if (!doc) throw new Error("This file is no longer available.");
  const { data: signed, error: sErr } = await supabase.storage
    .from(doc.storage_bucket)
    .createSignedUrl(doc.storage_path, DOWNLOAD_URL_SECONDS, { download: filename });
  if (sErr || !signed) throw new Error("Could not prepare this download. Try again.");
  return signed.signedUrl;
}

/** 1_234_567 -> "1.2 MB"; null/invalid -> null (the caller hides the size). */
export function formatFileSize(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
