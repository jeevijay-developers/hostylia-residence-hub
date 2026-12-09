import type { SupabaseClient } from "@supabase/supabase-js";

/** A confirmed answer ("present" / "absent") or "error" when the capability could not be read. */
export type BackendCapabilityState = "present" | "absent" | "error";

/**
 * Whether a backend contract item is deployed, as THREE states (see `public.backend_capabilities`,
 * migration 20261208090000_backend_capabilities.sql).
 *
 * `hasBackendCapability` (src/lib/backend-capabilities.ts) answers false on any read error, which is
 * right where the fallback is the safe side. It is wrong where the pre-migration path is LOOSER than the
 * new one (the legacy notice fan-out, the unverified-phone JS linkers): a transient read error would send
 * a request down that path after the migration is live. Here only a confirmed answer counts:
 *   - "present": the row is there;
 *   - "absent": the row, or the whole table (PGRST205 / 42P01), is missing, i.e. not deployed;
 *   - "error": anything else, after one retry. Callers must then not take the looser legacy path.
 * Never throws.
 */
export async function readBackendCapabilityState(
  supabase: SupabaseClient,
  key: string,
): Promise<BackendCapabilityState> {
  // Not in the generated DB types until they are regenerated after the migration is applied.
  const untyped = supabase as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (
          column: string,
          value: string,
        ) => {
          maybeSingle: () => PromiseLike<{
            data: unknown;
            error: { code?: string; message: string } | null;
          }>;
        };
      };
    };
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await untyped
        .from("backend_capabilities")
        .select("key")
        .eq("key", key)
        .maybeSingle();
      if (!error) return data !== null && data !== undefined ? "present" : "absent";
      if (error.code === "PGRST205" || error.code === "42P01") return "absent";
    } catch {
      // Network / runtime error: retry once, then report "error".
    }
  }
  return "error";
}
