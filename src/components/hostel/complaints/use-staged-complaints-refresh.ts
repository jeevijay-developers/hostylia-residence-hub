import { useCallback, useEffect, useId, useRef } from "react";
import { useQueryClient, type Query } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/** Side-panel queries (several v_complaints_feed reads each) that refresh after the list. */
const SIDE_KEYS = new Set(["priority-queue", "activity"]);
const isSide = (q: Query) => SIDE_KEYS.has(String(q.queryKey[2]));

/**
 * Refreshes one property's complaint queries in stages instead of all at once: the list,
 * counts and lookups first, then the priority queue, then the activity feed. Firing them
 * together (a dozen v_complaints_feed reads) ran past the database's statement timeout.
 * Overlapping calls (a save followed by its own realtime echo) coalesce into one more pass.
 *
 * Also subscribes to the property's complaint changes (the job useComplaintsRealtime did),
 * debounced so a burst of changes triggers a single staged refresh.
 */
export function useStagedComplaintsRefresh(propertyId: string) {
  const qc = useQueryClient();
  const instanceId = useId();
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const refresh = useCallback((): Promise<void> => {
    if (running.current) {
      again.current = true;
      return running.current;
    }
    const base = ["property-complaints", propertyId];
    const pass = async () => {
      do {
        again.current = false;
        // invalidateQueries resolves once the active queries have refetched (errors stay on
        // the queries themselves), so each stage waits for the one before it.
        await qc.invalidateQueries({ queryKey: base, predicate: (q) => !isSide(q) });
        await qc.invalidateQueries({ queryKey: [...base, "priority-queue"] });
        await qc.invalidateQueries({ queryKey: [...base, "activity"] });
      } while (again.current);
    };
    const p = pass().finally(() => {
      running.current = null;
    });
    running.current = p;
    return p;
  }, [qc, propertyId]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = supabase
      .channel(`property-complaints-${propertyId}-${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "complaints",
          filter: `property_id=eq.${propertyId}`,
        },
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => void refresh(), 400);
        },
      )
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [propertyId, instanceId, refresh]);

  return refresh;
}
