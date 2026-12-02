import { useEffect, useId } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import {
  useComplaintCategories,
  useComplaintComments,
  useComplaints,
  type ComplaintWithRelations,
} from "@/lib/complaint";
import { useKycComplete } from "@/lib/kyc";
import { useStudentPermissions } from "@/lib/staff-scope";
import { discardFailedComplaint, registerDocument } from "@/lib/student.functions";
import { complaintCommentSchema, ratingSchema } from "@/schemas/complaint";
import {
  complaintErrorMessage,
  submitStudentComplaint,
  type ComplaintFormValues,
  type StudentSelf,
  type SubmitComplaintResult,
} from "./create-complaint";

export { useComplaintCategories, useComplaintComments };
export type { ComplaintWithRelations };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidComplaintId(id: string): boolean {
  return UUID_RE.test(id);
}

// ─── Query keys ────────────────────────────────────────────────────────────
// Everything complaint-shaped lives under ["complaints", ...] so the existing
// ["complaints"] invalidations (RatingWidget, ComplaintForm, realtime) refresh it too.

export const complaintKeys = {
  all: ["complaints"] as const,
  detail: (id: string) => ["complaints", "detail", id] as const,
  attachments: (complaintId: string) => ["complaint-attachments", complaintId] as const,
  attachmentUrl: (documentId: string) => ["complaint-attachment-url", documentId] as const,
  comments: (complaintId: string) => ["complaint-comments", complaintId] as const,
};

// ─── Access ────────────────────────────────────────────────────────────────

export interface ComplaintWriteAccess {
  /** Student holds the complaints "edit" permission (can_student_edit_complaints, part 1). */
  canEdit: boolean;
  /** KYC verified (can_student_edit_complaints, part 2). */
  kycComplete: boolean;
  /** Both — show write actions (new complaint, comment, reopen, rate). RLS enforces it anyway. */
  canWrite: boolean;
  isLoading: boolean;
}

/** UX mirror of can_student_edit_complaints: permission + verified KYC. */
export function useComplaintWriteAccess(
  studentId: string | null | undefined,
): ComplaintWriteAccess {
  const { can, isLoading: permsLoading } = useStudentPermissions();
  const kyc = useKycComplete(studentId);
  const canEdit = can("complaints", "edit");
  return {
    canEdit,
    kycComplete: kyc.complete,
    canWrite: canEdit && kyc.complete,
    isLoading: permsLoading || kyc.isLoading,
  };
}

// ─── Reads ─────────────────────────────────────────────────────────────────

/**
 * The student's own complaints, newest first, from v_complaints_feed. Same
 * hook + key (["complaints", { propertyId, studentId }]) the old page used, so
 * realtime and other ["complaints"] invalidations keep hitting it.
 */
export function useMyComplaints(
  studentId: string | null | undefined,
  propertyId: string | null | undefined,
) {
  return useComplaints({ propertyId, studentId });
}

/**
 * One complaint for the details page (v_complaints_feed: includes category_name,
 * room/block labels). RLS returns no row for someone else's complaint -> null
 * ("not found"). Live-updates on changes to this row.
 */
export function useMyComplaint(complaintId: string, studentId: string | null | undefined) {
  const qc = useQueryClient();
  const instanceId = useId();
  const isValid = isValidComplaintId(complaintId);

  const query = useQuery({
    queryKey: complaintKeys.detail(complaintId),
    enabled: !!studentId && isValid,
    queryFn: async (): Promise<ComplaintWithRelations | null> => {
      if (!studentId) return null;
      const { data, error } = await supabase
        .from("v_complaints_feed")
        .select("*")
        .eq("id", complaintId)
        .eq("student_id", studentId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data as unknown as ComplaintWithRelations | null) ?? null;
    },
  });

  useEffect(() => {
    if (!isValid) return;
    const channel = supabase
      .channel(`student-complaint-${complaintId}-${instanceId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "complaints", filter: `id=eq.${complaintId}` },
        () => qc.invalidateQueries({ queryKey: complaintKeys.detail(complaintId) }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [complaintId, isValid, qc, instanceId]);

  return query;
}

/** Attachment metadata only — the storage path is never returned to callers. */
export interface ComplaintAttachment {
  id: string;
  document_type: string;
  original_filename: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  created_at: string;
}

/** Photos attached to a complaint (documents owner_type COMPLAINT; RLS: the student's own). */
export function useComplaintAttachments(complaintId: string | null | undefined) {
  return useQuery({
    queryKey: complaintKeys.attachments(complaintId ?? ""),
    enabled: !!complaintId && isValidComplaintId(complaintId),
    queryFn: async (): Promise<ComplaintAttachment[]> => {
      if (!complaintId) return [];
      const { data, error } = await supabase
        .from("documents")
        .select("id, document_type, original_filename, mime_type, size_bytes, created_at")
        .eq("owner_type", "COMPLAINT")
        .eq("owner_id", complaintId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

const ATTACHMENT_URL_SECONDS = 300;

/**
 * Short-lived signed URL for one attachment, signed on demand with the
 * student's own session (documents + complaint-media RLS apply). Re-signed
 * before the 5-minute expiry; pass `enabled=false` until it is on screen.
 */
export function useComplaintAttachmentUrl(documentId: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: complaintKeys.attachmentUrl(documentId ?? ""),
    enabled: enabled && !!documentId,
    staleTime: (ATTACHMENT_URL_SECONDS - 60) * 1000,
    gcTime: ATTACHMENT_URL_SECONDS * 1000,
    // Re-sign a minute before expiry while the page is open (visible tab only).
    refetchInterval: (ATTACHMENT_URL_SECONDS - 60) * 1000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<string> => {
      if (!documentId) throw new Error("No attachment selected.");
      const { data: doc, error } = await supabase
        .from("documents")
        .select("storage_bucket, storage_path")
        .eq("id", documentId)
        .eq("owner_type", "COMPLAINT")
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!doc) throw new Error("This photo is no longer available.");
      const { data: signed, error: sErr } = await supabase.storage
        .from(doc.storage_bucket)
        .createSignedUrl(doc.storage_path, ATTACHMENT_URL_SECONDS);
      if (sErr || !signed) throw new Error("Could not open this photo.");
      return signed.signedUrl;
    },
  });
}

// ─── Mutations ─────────────────────────────────────────────────────────────
// Errors are already friendly (complaintErrorMessage) — show `error.message` in a toast.

export interface CreateComplaintVariables {
  values: ComplaintFormValues;
  photos?: readonly File[];
}

/** File a new complaint (+ photos). Resolves to { id, failedPhotos }. */
export function useCreateComplaint(student: StudentSelf | null | undefined) {
  const qc = useQueryClient();
  const register = useServerFn(registerDocument);
  const discard = useServerFn(discardFailedComplaint);
  return useMutation<SubmitComplaintResult, Error, CreateComplaintVariables>({
    mutationFn: async ({ values, photos }) => {
      try {
        if (!student) throw new Error("Your student profile could not be found.");
        return await submitStudentComplaint({
          student,
          values,
          photos,
          deps: { register, discard },
        });
      } catch (e) {
        throw new Error(complaintErrorMessage(e, "Could not submit your complaint."));
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: complaintKeys.all });
    },
  });
}

type ComplaintRef = Pick<ComplaintWithRelations, "id" | "tenant_id" | "property_id">;

async function insertComment(complaint: ComplaintRef, body: string): Promise<void> {
  const parsed = complaintCommentSchema.parse({ body });
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) throw new Error("You must be signed in to comment.");
  const { error } = await supabase.from("complaint_comments").insert({
    tenant_id: complaint.tenant_id,
    property_id: complaint.property_id,
    complaint_id: complaint.id,
    author_user_id: u.user.id,
    body: parsed.body,
  });
  if (error) throw error;
}

/** Post a comment on the student's own complaint (RLS: complaint comments student insert). */
export function useAddComplaintComment(complaint: ComplaintRef) {
  const qc = useQueryClient();
  return useMutation<void, Error, { body: string }>({
    mutationFn: async ({ body }) => {
      try {
        await insertComment(complaint, body);
      } catch (e) {
        throw new Error(complaintErrorMessage(e, "Could not send your message."));
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: complaintKeys.comments(complaint.id) });
    },
  });
}

/**
 * Reopen the student's own RESOLVED complaint inside the 48h window (gate with
 * isReopenable first). Optional `reason` is posted as a comment after the
 * reopen succeeds. `.select()` detects a silent 0-row (RLS-filtered) update.
 */
export function useReopenComplaint(complaint: ComplaintRef) {
  const qc = useQueryClient();
  return useMutation<{ isReasonSaved: boolean }, Error, { reason?: string }>({
    mutationFn: async ({ reason }) => {
      try {
        const { data, error } = await supabase
          .from("complaints")
          .update({ status: "REOPENED" })
          .eq("id", complaint.id)
          // Only a RESOLVED row can be reopened; a repeat tap matches 0 rows
          // instead of a no-op success that would re-post the reason.
          .eq("status", "RESOLVED")
          .select("id");
        if (error) throw error;
        if (!data || data.length === 0) {
          throw new Error(
            "This complaint could not be reopened. It may have changed — refresh and try again.",
          );
        }
      } catch (e) {
        throw new Error(complaintErrorMessage(e, "Could not reopen this complaint."));
      }
      const trimmed = reason?.trim();
      if (!trimmed) return { isReasonSaved: false };
      try {
        await insertComment(complaint, trimmed);
        return { isReasonSaved: true };
      } catch {
        // The reopen itself succeeded; the caller can tell the student to add the note again.
        return { isReasonSaved: false };
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: complaintKeys.all });
      void qc.invalidateQueries({ queryKey: complaintKeys.comments(complaint.id) });
    },
  });
}

/** Save a 1-5 star rating (+ optional comment) on a RESOLVED/CLOSED complaint (gate with canRate). */
export function useRateComplaint(complaint: Pick<ComplaintWithRelations, "id">) {
  const qc = useQueryClient();
  return useMutation<void, Error, { rating: number; comment?: string }>({
    mutationFn: async ({ rating, comment }) => {
      try {
        const parsed = ratingSchema.parse({ rating, rating_comment: comment ?? "" });
        const { data, error } = await supabase
          .from("complaints")
          .update({ rating: parsed.rating, rating_comment: parsed.rating_comment || null })
          .eq("id", complaint.id)
          .select("id");
        if (error) throw error;
        if (!data || data.length === 0) {
          throw new Error("Could not save your rating. Refresh and try again.");
        }
      } catch (e) {
        throw new Error(complaintErrorMessage(e, "Could not save your rating."));
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: complaintKeys.all });
    },
  });
}
