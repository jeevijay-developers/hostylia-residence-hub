import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Whether a Mobile v2 backend contract item is deployed to this database, read from
 * `public.backend_capabilities` (migration 20261208090000_backend_capabilities.sql; readable by anon
 * and authenticated, written only by migrations).
 *
 * Used where a web code path must change behaviour only once the matching migration is live, so the
 * web build can ship (Lovable sync) before or after the migrations without a gap. Example: the web gate
 * scan stops writing its own in-app rows only once 'B1' (trg_gate_events_notify) is live.
 *
 * Never throws. A missing table (PGRST205 / 42P01), a missing row, or any read error returns false, so
 * callers fall back to the pre-migration behaviour (at worst a duplicate notification, never a lost one).
 */
export async function hasBackendCapability(
  supabase: SupabaseClient,
  key: string,
): Promise<boolean> {
  try {
    // Not in the generated DB types until they are regenerated after the migration is applied.
    const untyped = supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (
            column: string,
            value: string,
          ) => {
            maybeSingle: () => PromiseLike<{ data: unknown; error: { message: string } | null }>;
          };
        };
      };
    };
    const { data, error } = await untyped
      .from("backend_capabilities")
      .select("key")
      .eq("key", key)
      .maybeSingle();
    if (error) return false;
    return data !== null && data !== undefined;
  } catch {
    return false;
  }
}
