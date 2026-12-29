/** Why a provider sign-in (Google) came back without a session. */
export type AuthRedirectError = "cancelled" | "banned" | "failed";

/**
 * Supabase Auth returns to `redirectTo` with `error` / `error_code` in the query
 * string, the fragment, or both. Returns null when the URL carries no error.
 */
export function readAuthRedirectError(url: string): AuthRedirectError | null {
  const { searchParams, hash } = new URL(url);
  const fragment = new URLSearchParams(hash.replace(/^#/, ""));
  const read = (key: string) => searchParams.get(key) ?? fragment.get(key);

  const error = read("error");
  const code = read("error_code");
  if (!error && !code) return null;
  if (code === "user_banned") return "banned";
  // Pressing Cancel on Google's page: access_denied, with no Supabase error code.
  if (error === "access_denied" && !code) return "cancelled";
  return "failed";
}
