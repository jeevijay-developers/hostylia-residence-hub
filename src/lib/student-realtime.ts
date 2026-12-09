import { useEffect, useId } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { createInvalidationBatcher } from "@/lib/realtime-coalesce";

/**
 * Keeps the student list / detail queries and the property Students tab fresh
 * when a students row changes (e.g. an applicant's account gets linked after signup). Used by both the Admin
 * and Warden views, which share the same query keys, so they stay in step.
 * RLS filters what each subscriber receives, so this widens no access.
 *
 * Events are coalesced (see realtime-coalesce.ts): a bulk import emits one event per row, and the
 * Students tab key alone covers several count queries, so per-row invalidation was a refetch storm.
 */
export function useStudentsRealtime(propertyId: string | null | undefined) {
  const qc = useQueryClient();
  const instanceId = useId();

  useEffect(() => {
    if (!propertyId) return;
    const batcher = createInvalidationBatcher(qc);
    // Unique topic per hook instance: supabase.channel() returns an existing joined
    // channel for the same topic, and adding callbacks after subscribe() throws.
    const channel = supabase
      .channel(`students-${propertyId}-${instanceId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "students", filter: `property_id=eq.${propertyId}` },
        (payload) => {
          const id = (payload.new as { id?: string }).id;
          const keys: QueryKey[] = [
            ["students-list"],
            ["students-tab", propertyId],
            id ? ["student", id] : ["student"],
          ];
          batcher.schedule(keys);
        },
      )
      .subscribe();
    return () => {
      batcher.cancel();
      void supabase.removeChannel(channel);
    };
  }, [propertyId, instanceId, qc]);
}
