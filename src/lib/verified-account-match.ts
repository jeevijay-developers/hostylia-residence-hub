import { z } from "zod";

/**
 * QA SEC-1: the login a student record may be linked to, matched only on identifiers Supabase Auth
 * verified (auth.users email_confirmed_at / phone_confirmed_at), through SQL fn_match_verified_account
 * (20261208092400_confirm_admission_verified_match.sql). Never match on public.profiles.email / phone:
 * every user can set those on their own profile without verifying them.
 *
 * The mobile app reaches the same rule through the post-login-link Edge Function (confirm_admission);
 * keep both callers in step. service_role only: pass the server admin client, never a browser client.
 */
export const verifiedAccountMatchSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("ok"), profile_id: z.string().uuid() }),
  z.object({ status: z.literal("ambiguous"), count: z.number().int() }),
]);
export type VerifiedAccountMatch = z.infer<typeof verifiedAccountMatchSchema>;

export const ACCOUNT_NOT_VERIFIED_MESSAGE =
  "No verified account uses this student's phone or email yet. Ask them to sign in once and verify their phone or email, then confirm again.";

export const ACCOUNT_AMBIGUOUS_MESSAGE =
  "More than one account matches this student's contact details. Check with the student which one is theirs before linking.";

type AdminRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Throws on a failed call or an unexpected result: the caller must not link on a guess. */
export async function matchVerifiedAccount(
  admin: unknown,
  email: string | null,
  phone: string | null,
): Promise<VerifiedAccountMatch> {
  // Not in the generated DB types until they are regenerated after the migration.
  const { data, error } = await (admin as AdminRpc).rpc("fn_match_verified_account", {
    p_email: email,
    p_phone: phone,
  });
  if (error) throw new Error(`Could not look up the student's account: ${error.message}`);
  const parsed = verifiedAccountMatchSchema.safeParse(data);
  if (!parsed.success) throw new Error("Could not look up the student's account");
  return parsed.data;
}
