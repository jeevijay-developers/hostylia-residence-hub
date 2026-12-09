import { z } from "zod";

/**
 * Post-login linking through SQL fn_post_login_link (B5, 20261208090600; D-TAKEOVER review step in
 * B24, 20261208092100) - the same function the mobile app reaches through the post-login-link Edge
 * Function, so a parent or student signing in on either app is linked by exactly the same rules:
 *   - only by the VERIFIED auth phone (and the public-applicant email/phone rule);
 *   - a student row only on a single unambiguous match, never into a SUSPENDED / REVOKED membership;
 *   - a guardian row already linked to another login is never re-linked (D-TAKEOVER): a staff review
 *     item is opened, audited and sent to the Hostel Admins instead.
 * service_role only: pass the server admin client, never a browser client.
 */
export const postLoginLinkResultSchema = z.object({
  guardians_linked: z.number().int(),
  students_linked: z.number().int(),
  student_link_reason: z.string().nullable(),
  guardian_reviews_opened: z.number().int().optional(),
  guardian_review_pending: z.boolean().optional(),
});
export type PostLoginLinkResult = z.infer<typeof postLoginLinkResultSchema>;

type AdminRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Returns null when the call or its result fails; sign-in must never break on linking. */
export async function runPostLoginLink(
  admin: unknown,
  userId: string,
): Promise<PostLoginLinkResult | null> {
  try {
    // Not in the generated DB types until they are regenerated after the migration.
    const { data, error } = await (admin as AdminRpc).rpc("fn_post_login_link", {
      p_user_id: userId,
    });
    if (error) {
      console.warn("[post-login-link] fn_post_login_link failed", error.code, error.message);
      return null;
    }
    const parsed = postLoginLinkResultSchema.safeParse(data);
    if (!parsed.success) {
      console.warn("[post-login-link] unexpected result shape", parsed.error.message);
      return null;
    }
    return parsed.data;
  } catch (e) {
    console.warn("[post-login-link] threw", e);
    return null;
  }
}

/**
 * Server-side pre-filter for the legacy (pre-B5) JS phone matching in post-login.functions.ts and
 * parent-link.functions.ts. Stored phones are digits with an
 * optional leading "+" (E.164 or 10 digits), so every number phoneNumbersMatch accepts ends with the same
 * last-10 digits (or, for a short number, with the same digits): `LIKE '%<digits>'` returns a superset of
 * the matches and phoneNumbersMatch then decides exactly. Replaces reading every unlinked guardian /
 * student of every tenant, which PostgREST also cut off at 1000 rows.
 */
export function phoneSuffixPattern(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  return `%${digits.length >= 10 ? digits.slice(-10) : digits}`;
}
