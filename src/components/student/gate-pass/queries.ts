import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { useResolvedRole } from "@/lib/user-role";
import type { GatePassRow } from "./gate-pass-status";

/** How many recent passes the list loads (same limit the Home gate-pass tile uses). */
export const MY_PASSES_LIMIT = 20;

/**
 * The signed-in student's own live record (RLS: self only). RLS also returns archived records of the same
 * login, so they are filtered here: two rows would make maybeSingle() fail for good.
 */
export function useMyStudent() {
  const role = useResolvedRole();
  const uid = role.data?.userId ?? null;
  const q = useQuery({
    queryKey: ["me-student", uid],
    enabled: !!uid,
    queryFn: async () => {
      if (!uid) return null;
      const { data, error } = await supabase
        .from("students")
        .select("id")
        .eq("profile_id", uid)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
  return { ...q, isLoading: role.isLoading || q.isLoading };
}

/** Latest passes for the student. Key/select/limit shared with the Home gate-pass tile. */
export function useMyGatePasses(studentId: string | undefined) {
  return useQuery({
    queryKey: ["my-passes", studentId],
    enabled: !!studentId,
    queryFn: async (): Promise<GatePassRow[]> => {
      if (!studentId) return [];
      const { data, error } = await supabase
        .from("gate_passes")
        .select("*")
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(MY_PASSES_LIMIT);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One pass for the details page. Keyed under ["my-passes"] so the cancel
 * mutation's ["my-passes"] invalidation refreshes it too. RLS returns no row
 * for a pass that isn't the student's own — treated as "not found".
 */
export function useMyGatePass(studentId: string | undefined, passId: string) {
  const isValidId = UUID_RE.test(passId);
  return useQuery({
    queryKey: ["my-passes", "detail", passId],
    enabled: !!studentId && isValidId,
    queryFn: async (): Promise<GatePassRow | null> => {
      if (!studentId) return null;
      const { data, error } = await supabase
        .from("gate_passes")
        .select("*")
        .eq("id", passId)
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

export function isValidPassId(passId: string): boolean {
  return UUID_RE.test(passId);
}

export interface GatePassApproval {
  id: string;
  approver_type: string;
  decision: string;
  reason: string | null;
  created_at: string;
}

/** Approval/rejection history rows for one pass (RLS gpa_read_scoped: the student's own passes). */
export function useGatePassApprovals(passId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["my-passes", "approvals", passId],
    enabled: !!passId && enabled,
    queryFn: async (): Promise<GatePassApproval[]> => {
      if (!passId) return [];
      const { data, error } = await supabase
        .from("gate_pass_approvals")
        .select("id, approver_type, decision, reason, created_at")
        .eq("gate_pass_id", passId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
