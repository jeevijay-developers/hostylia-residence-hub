import { ZodError, type z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import type { useStudentSelf } from "@/lib/complaint";
import { complaintFormSchema } from "@/schemas/complaint";

/** The signed-in student's record + active allocation, as returned by `useStudentSelf()`. */
export type StudentSelf = NonNullable<ReturnType<typeof useStudentSelf>["data"]>;

/** Raw form values; parsed with the shared `complaintFormSchema` (one schema per entity). */
export type ComplaintFormValues = z.input<typeof complaintFormSchema>;

/** Bucket rules for `complaint-media` (private; 2 MB; JPG/PNG/WebP) — checked before anything is written. */
export const COMPLAINT_PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const COMPLAINT_PHOTO_ACCEPT = COMPLAINT_PHOTO_MIME_TYPES.join(",");
export const MAX_COMPLAINT_PHOTO_BYTES = 2 * 1024 * 1024;
export const MAX_COMPLAINT_PHOTOS = 3;

/** Friendly reason a photo can't be attached, or null when it is fine. */
export function validateComplaintPhoto(file: File): string | null {
  const type = (file.type || "").toLowerCase();
  if (!(COMPLAINT_PHOTO_MIME_TYPES as readonly string[]).includes(type)) {
    return `"${file.name}" is not a supported photo. Use a JPG, PNG or WebP image.`;
  }
  if (file.size > MAX_COMPLAINT_PHOTO_BYTES) {
    return `"${file.name}" is larger than 2 MB. Please choose a smaller photo.`;
  }
  return null;
}

/**
 * Server functions the submit flow needs. Pass the `useServerFn(registerDocument)` /
 * `useServerFn(discardFailedComplaint)` wrappers from `@/lib/student.functions`.
 */
export interface ComplaintSubmitDeps {
  register: (opts: {
    data: {
      tenant_id: string;
      property_id: string;
      owner_type: "COMPLAINT";
      owner_id: string;
      document_type: string;
      storage_bucket: string;
      storage_path: string;
      original_filename: string;
      mime_type: string;
      size_bytes: number;
    };
  }) => Promise<unknown>;
  discard: (opts: { data: { complaint_id: string; storage_path?: string } }) => Promise<unknown>;
}

export interface SubmitComplaintArgs {
  student: StudentSelf;
  values: ComplaintFormValues;
  photos?: readonly File[];
  deps: ComplaintSubmitDeps;
}

export interface SubmitComplaintResult {
  id: string;
  /** Photos after the first that could not be attached (the complaint itself was filed). */
  failedPhotos: number;
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-");
  return cleaned.slice(-80) || "photo";
}

/**
 * Files a complaint for the signed-in student (RLS: own record only; triggers
 * fill complaint_number / sla_due_at), auto-tagging block/room/bed from the
 * active allocation, then uploads photos to `complaint-media` and registers a
 * `documents` row for each. If the FIRST photo fails, the brand-new complaint
 * is discarded (so a retry never leaves a photo-less duplicate) and the error
 * is thrown; failures on later photos are reported via `failedPhotos`.
 */
export async function submitStudentComplaint({
  student,
  values,
  photos = [],
  deps,
}: SubmitComplaintArgs): Promise<SubmitComplaintResult> {
  const parsed = complaintFormSchema.parse(values);
  if (photos.length > MAX_COMPLAINT_PHOTOS) {
    throw new Error(`You can attach up to ${MAX_COMPLAINT_PHOTOS} photos.`);
  }
  for (const photo of photos) {
    const invalid = validateComplaintPhoto(photo);
    if (invalid) throw new Error(invalid);
  }

  const s = student;
  const { data: inserted, error } = await supabase
    .from("complaints")
    .insert({
      tenant_id: s.tenant_id,
      property_id: s.property_id,
      student_id: s.id,
      block_id: s.allocation?.block_id ?? null,
      room_id: s.allocation?.room_id ?? null,
      bed_id: s.allocation?.bed_id ?? null,
      category_id: parsed.category_id,
      title: parsed.title,
      description: parsed.description,
      priority: parsed.priority ?? "MEDIUM",
      is_anonymous: parsed.is_anonymous,
      complaint_number: "", // trigger fills
      sla_due_at: new Date().toISOString(), // trigger overwrites
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  let failedPhotos = 0;
  for (const [index, photo] of photos.entries()) {
    const path = `${s.tenant_id}/${s.property_id}/${inserted.id}/${Date.now()}-${index}-${safeFileName(photo.name)}`;
    try {
      const { error: upErr } = await supabase.storage
        .from("complaint-media")
        .upload(path, photo, { contentType: photo.type, upsert: false });
      if (upErr) throw upErr;
      await deps.register({
        data: {
          tenant_id: s.tenant_id,
          property_id: s.property_id,
          owner_type: "COMPLAINT",
          owner_id: inserted.id,
          document_type: "PHOTO",
          storage_bucket: "complaint-media",
          storage_path: path,
          original_filename: photo.name,
          mime_type: photo.type || "image/jpeg",
          size_bytes: photo.size,
        },
      });
    } catch (e) {
      if (index > 0) {
        failedPhotos += 1;
        continue;
      }
      // Don't leave a photo-less complaint / orphaned file behind; the
      // student can resubmit with the photo.
      await deps
        .discard({ data: { complaint_id: inserted.id, storage_path: path } })
        .catch(() => undefined);
      throw e;
    }
  }
  return { id: inserted.id, failedPhotos };
}

const ZOD_FIELD_MESSAGES: Record<string, string> = {
  category_id: "Choose a category.",
  title: "Enter a title between 3 and 160 characters.",
  description: "Describe the issue in at least 5 characters.",
  priority: "Choose a valid priority.",
  rating: "Pick between 1 and 5 stars.",
  rating_comment: "Keep your feedback under 1000 characters.",
};

/**
 * Friendly text for complaint write errors: Zod issues, the DB guard/trigger
 * messages (fn_complaints_guard_self_update, fn_complaint_validate_status_transition)
 * and RLS denials. Never shows raw enums, SQL or JSON.
 */
export function complaintErrorMessage(e: unknown, fallback: string): string {
  if (e instanceof ZodError) {
    const issue = e.issues[0];
    if (!issue) return fallback;
    const field = String(issue.path[0] ?? "");
    // complaintCommentSchema's messages ("Write a message") are already friendly.
    if (field === "body") {
      return issue.code === "too_big" ? "Keep your message under 2000 characters." : issue.message;
    }
    return ZOD_FIELD_MESSAGES[field] ?? fallback;
  }
  const message =
    e && typeof e === "object" && "message" in e
      ? String((e as { message?: unknown }).message)
      : "";
  const code =
    e && typeof e === "object" && "code" in e ? String((e as { code?: unknown }).code) : "";
  const m = message.toLowerCase();
  if (m.includes("closed complaint can only be reopened")) {
    return "This complaint is closed and can no longer be reopened. Contact the hostel office if the issue is back.";
  }
  if (m.includes("cancelled complaint"))
    return "A cancelled complaint can't be reopened or changed.";
  if (m.includes("staff-controlled") || m.includes("only the student can reopen")) {
    return "This complaint can no longer be reopened — the 48-hour reopen window has ended.";
  }
  if (m.includes("invalid complaint status change")) {
    return "This complaint can't be changed from its current status. Refresh to see the latest status.";
  }
  if (code === "42501" || m.includes("row-level security") || m.includes("permission denied")) {
    return "You don't have permission to do this. Your KYC may be pending, or your complaint access may be view-only.";
  }
  if (m.includes("exceeded the maximum allowed size") || m.includes("payload too large")) {
    return "That photo is too large. Please choose one under 2 MB.";
  }
  if (m.includes("mime type") && m.includes("not supported")) {
    return "That file type isn't supported. Use a JPG, PNG or WebP photo.";
  }
  return message || fallback;
}
