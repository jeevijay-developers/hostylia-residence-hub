import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { readBackendCapabilityState } from "@/lib/backend-capability-state";
import { phoneSuffixPattern, runPostLoginLink } from "@/lib/post-login-link";
import { normalizeIndianPhone, phoneNumbersMatch } from "@/schemas/auth";

/**
 * After a phone-OTP verify, backfill `guardians.profile_id` for any guardian
 * rows whose `phone` matches the authenticated user's phone and that don't
 * yet have a linked profile. Idempotent — safe to call on every login.
 *
 * We match on phone because guardian records are created by admins before
 * the parent ever signs in. Uses supabaseAdmin because guardians rows are
 * not readable by the parent until their profile_id is set (chicken-and-egg).
 *
 * B5 live: delegates to SQL fn_post_login_link (src/lib/post-login-link.ts), the
 * function the mobile `post-login-link` Edge Function calls, so both apps link by
 * the same rules. A guardian row already linked to ANOTHER login is never taken
 * over (owner decision D-TAKEOVER): with B24 a staff review is opened instead and
 * `reviewPending` is true. The legacy path below only ever claims unlinked rows.
 */
export const linkGuardianProfileOnLogin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId, supabase } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Only a confirmed "absent" (B5 not deployed) takes the legacy JS path below. "present", and an
    // "error" reading the capability, go through SQL: a missing function just logs and links nothing.
    if ((await readBackendCapabilityState(supabase, "B5")) !== "absent") {
      const result = await runPostLoginLink(supabaseAdmin, userId);
      // A failed SQL call (already logged) is not retried with the looser JS rules below (unverified
      // phone, no D-TAKEOVER review): /post-login links again.
      return {
        linked: result?.guardians_linked ?? 0,
        reviewPending: result?.guardian_review_pending === true,
      };
    }

    const { data: userRes, error: uErr } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (uErr || !userRes.user?.phone) return { linked: 0, reviewPending: false };

    const authPhone = normalizeIndianPhone(userRes.user.phone);
    const pattern = phoneSuffixPattern(authPhone);
    if (!pattern) return { linked: 0, reviewPending: false };
    // Pre-filtered by the phone's last digits in the database (phoneNumbersMatch decides exactly below)
    // instead of reading every unlinked guardian of every tenant.
    const { data: candidates, error: listErr } = await supabaseAdmin
      .from("guardians")
      .select("id, phone")
      .is("profile_id", null)
      .is("deleted_at", null)
      .like("phone", pattern);
    if (listErr) throw new Error(listErr.message);

    const matches = (candidates ?? []).filter((row) =>
      phoneNumbersMatch(authPhone, row.phone ?? ""),
    );
    for (const row of matches) {
      const { error } = await supabaseAdmin
        .from("guardians")
        .update({ profile_id: userId, portal_access_enabled: true })
        .eq("id", row.id);
      if (error) throw new Error(error.message);
    }

    return { linked: matches.length, reviewPending: false };
  });
