import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAttendance, useMessMenusForDate } from "@/lib/ops";
import { useComplaintActivitySince } from "@/lib/complaint";
import { supabase } from "@/integrations/supabase/client";

export interface ActivityItem {
  type: string;
  detail: string;
  at: string;
}

/**
 * Today's warden activity feed — attendance submissions, complaint
 * updates/resolutions, gate pass approvals, and menu publishes — shared by
 * the daily-brief summary card (sliced to a handful) and the full
 * /warden/activity page (unsliced) so both stay in sync off one assembly.
 */
export function useRecentActivity(propertyId: string | null) {
  const today = new Date().toISOString().slice(0, 10);
  const attendanceQ = useAttendance(propertyId, today);
  // Only complaints updated or resolved today (UTC day, the same day the rows are matched on below).
  const complaintsQ = useComplaintActivitySince(propertyId, `${today}T00:00:00Z`);
  const menusQ = useMessMenusForDate(propertyId, today);

  const approvedTodayQ = useQuery({
    queryKey: ["gate-passes-approved-today", propertyId, today],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_passes")
        .select("id, pass_number, warden_approved_at, status")
        .eq("property_id", propertyId!)
        .eq("status", "APPROVED")
        .gte("warden_approved_at", `${today}T00:00:00`)
        .order("warden_approved_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // New requests (any status) created today. Keyed under "gate-passes" so the realtime
  // gate_passes subscription in useGatePasses (which invalidates ["gate-passes"]) refreshes it.
  const requestedTodayQ = useQuery({
    queryKey: ["gate-passes", "requested-today", propertyId, today],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("gate_passes")
        .select("id, pass_number, created_at, students(full_name)")
        .eq("property_id", propertyId!)
        .is("deleted_at", null)
        .gte("created_at", `${today}T00:00:00`)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const items = useMemo(() => {
    const list: ActivityItem[] = [];

    const attendanceGroups = new Map<string, number>();
    for (const a of attendanceQ.data ?? []) {
      attendanceGroups.set(a.marked_at, (attendanceGroups.get(a.marked_at) ?? 0) + 1);
    }
    for (const [at, count] of attendanceGroups) {
      list.push({
        type: "Attendance Submitted",
        detail: `${count} student${count === 1 ? "" : "s"} marked`,
        at,
      });
    }

    for (const c of complaintsQ.data ?? []) {
      const updatedToday = c.updated_at?.slice(0, 10) === today;
      const resolvedToday = c.status === "RESOLVED" && c.resolved_at?.slice(0, 10) === today;
      if (resolvedToday) {
        list.push({
          type: "Complaint Resolved",
          detail: `${c.complaint_number} — ${c.title}`,
          at: c.resolved_at!,
        });
      } else if (updatedToday) {
        list.push({
          type: "Complaint Updated",
          detail: `${c.complaint_number} — ${c.title}`,
          at: c.updated_at,
        });
      }
    }

    for (const g of approvedTodayQ.data ?? []) {
      if (g.warden_approved_at) {
        list.push({ type: "Gate Pass Approved", detail: g.pass_number, at: g.warden_approved_at });
      }
    }

    for (const g of requestedTodayQ.data ?? []) {
      const studentName = g.students?.full_name;
      list.push({
        type: "Gate Pass Requested",
        detail: studentName ? `${g.pass_number} — ${studentName}` : g.pass_number,
        at: g.created_at,
      });
    }

    for (const m of menusQ.data ?? []) {
      if (m.published_at) {
        list.push({
          type: "Menu Published",
          detail: `${m.meal}${m.title ? ` — ${m.title}` : ""}`,
          at: m.published_at,
        });
      }
    }

    return list.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }, [
    attendanceQ.data,
    complaintsQ.data,
    approvedTodayQ.data,
    requestedTodayQ.data,
    menusQ.data,
    today,
  ]);

  const isLoading =
    attendanceQ.isLoading ||
    complaintsQ.isLoading ||
    menusQ.isLoading ||
    approvedTodayQ.isLoading ||
    requestedTodayQ.isLoading;

  const sources = [attendanceQ, complaintsQ, menusQ, approvedTodayQ, requestedTodayQ];
  // Any failed source makes the feed incomplete, so callers show an error +
  // retry instead of a misleading "No activity yet today".
  const isError = sources.some((q) => q.isError);
  const isFetching = sources.some((q) => q.isFetching);
  const refetch = () => {
    for (const q of sources) {
      if (q.isError) void q.refetch();
    }
  };

  return { items, isLoading, isError, isFetching, refetch };
}
