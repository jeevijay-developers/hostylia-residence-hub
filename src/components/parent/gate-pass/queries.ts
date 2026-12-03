import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/** Most recent passes loaded for the selected child (same bound as the old GatePassPanel). */
export const PARENT_PASSES_LIMIT = 20;
/** Most recent gate events loaded (same bound as GateHistoryList). */
export const PARENT_GATE_EVENTS_LIMIT = 30;

export interface ParentGatePassRow {
  id: string;
  pass_number: string;
  status: string;
  reason: string;
  destination: string | null;
  out_at: string;
  expected_in_at: string;
  actual_out_at: string | null;
  actual_in_at: string | null;
  decision_reason: string | null;
  created_at: string;
}

/**
 * The child's recent gate passes, newest first. RLS: gp_parent_read (linked,
 * not unlinked, `can_view_gate_events`). Read-only — parents no longer approve
 * or reject passes (every request goes straight to the warden). Never selects
 * the QR token columns.
 */
export function useParentGatePasses(studentId: string) {
  return useQuery({
    queryKey: ["parent-gate-passes", studentId],
    queryFn: async (): Promise<ParentGatePassRow[]> => {
      const { data, error } = await supabase
        .from("gate_passes")
        .select(
          "id, pass_number, status, reason, destination, out_at, expected_in_at, actual_out_at, actual_in_at, decision_reason, created_at",
        )
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(PARENT_PASSES_LIMIT);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

export interface ParentGateEventRow {
  id: string;
  direction: string;
  event_at: string;
  is_late: boolean | null;
}

/**
 * The child's gate in/out events, newest first. RLS: ge_parent_read (same
 * `can_view_gate_events` flag). Same key and select as GateHistoryList (used on
 * the Attendance screen) so both share one cache entry.
 */
export function useParentGateEvents(studentId: string) {
  return useQuery({
    queryKey: ["parent-gate-history", studentId],
    queryFn: async (): Promise<ParentGateEventRow[]> => {
      const { data, error } = await supabase
        .from("gate_events")
        .select("id, direction, event_at, is_late")
        .eq("student_id", studentId)
        .order("event_at", { ascending: false })
        .limit(PARENT_GATE_EVENTS_LIMIT);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
