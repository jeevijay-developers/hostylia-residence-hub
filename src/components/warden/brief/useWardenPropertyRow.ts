import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/**
 * The warden's own property row (id + name), RLS-scoped. Used by the Staff
 * screen to confirm the assigned property still exists.
 */
export function useWardenPropertyRow(propertyId: string | null) {
  return useQuery({
    queryKey: ["warden-own-property-row", propertyId, "name"],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("id, name")
        .eq("id", propertyId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error("We couldn't load your property. Please try again.");
      return data;
    },
  });
}
