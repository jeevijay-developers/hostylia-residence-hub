import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** Window in which a burst of realtime events collapses into one refetch per query key. */
export const REALTIME_COALESCE_MS = 400;

export interface InvalidationBatcher {
  /** Queue query keys; each distinct key is invalidated once when the window closes. */
  schedule: (keys: QueryKey[]) => void;
  /** Drop anything still queued (call from the effect cleanup that created the batcher). */
  cancel: () => void;
}

/**
 * Coalesces realtime-driven invalidations, the same way the mobile app's staff live channel does
 * (hostylia-mobile src/features/staff/shared/live.tsx). Postgres changes arrive one event per row, so
 * a bulk write (a student import, a roll-call save, an evening gate rush) would otherwise restart the
 * same queries once per row for every open tab. Keys queued within REALTIME_COALESCE_MS of the first
 * event are invalidated once each when the window closes.
 *
 * Create one inside the useEffect that owns the channel and call cancel() in its cleanup.
 */
export function createInvalidationBatcher(
  qc: QueryClient,
  delayMs: number = REALTIME_COALESCE_MS,
): InvalidationBatcher {
  const pending = new Map<string, QueryKey>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    const keys = [...pending.values()];
    pending.clear();
    for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
  };

  return {
    schedule(keys) {
      for (const key of keys) pending.set(JSON.stringify(key), key);
      if (timer === null) timer = setTimeout(flush, delayMs);
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      pending.clear();
    },
  };
}
