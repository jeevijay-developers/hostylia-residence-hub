/**
 * Date formats shared with the Gate Pass screens so every student list/detail
 * page reads the same way: "15 Nov, 10:24 AM" in lists, "15 Nov 2026, 10:24 AM"
 * on details. Both return "—" for a missing/invalid timestamp.
 */
export {
  formatLongDateTime,
  formatShortDateTime,
} from "@/components/student/gate-pass/gate-pass-status";

/** Complaint number ("C-2611-0005") with a safe fallback for headings and rows. */
export function complaintReference(c: { complaint_number: string | null }): string {
  return c.complaint_number?.trim() || "Complaint";
}
