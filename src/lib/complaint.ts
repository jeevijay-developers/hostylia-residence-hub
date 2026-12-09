import { useEffect, useId } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { createInvalidationBatcher } from "@/lib/realtime-coalesce";

export type ComplaintRow = Database["public"]["Tables"]["complaints"]["Row"];
export type CategoryRow = Database["public"]["Tables"]["complaint_categories"]["Row"];

/**
 * Complaint row enriched with student/room/block/category display info via
 * `v_complaints_feed` (see the 20260819120000 migration) instead of raw
 * embedded joins — the view masks `student_*` fields to null at the database
 * level when `is_anonymous` is true, so an anonymous student's identity is
 * never sent to Admin/Warden clients in the first place, not just hidden in
 * the UI. Declared as `ComplaintRow &` (rather than the view's own row type)
 * so this stays a drop-in for components typed against the base complaint
 * shape (e.g. RatingWidget, ComplaintTimeline); the view's select list omits
 * `created_by`/`deleted_at`/`deleted_by`, which those components don't read.
 */
export type ComplaintWithRelations = ComplaintRow & {
  is_anonymous: boolean;
  student_full_name: string | null;
  student_admission_number: string | null;
  student_profile_id: string | null;
  student_avatar_path: string | null;
  room_number: string | null;
  block_name: string | null;
  category_name: string | null;
};

/**
 * The single "open complaint" definition shared by every count/filter in the
 * app (Admin Dashboard's "Open complaints" KPI, the Complaints page's OPEN
 * filter, fn_scan_complaint_sla_breaches) — everything except
 * RESOLVED/CLOSED/CANCELLED. Kept in one place so a dashboard count and a
 * list filter can never drift apart on what "open" means.
 */
export const OPEN_COMPLAINT_STATUSES = [
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "WAITING_FOR_STUDENT",
  "REOPENED",
] as const;

const COMPLAINT_FEED_COLUMNS =
  "id, tenant_id, property_id, block_id, room_id, bed_id, student_id, category_id, complaint_number, title, description, priority, status, assigned_to, assigned_at, sla_due_at, sla_breached_at, resolved_at, resolved_by, closed_at, resolution_summary, rating, rating_comment, reopen_until, is_anonymous, created_at, updated_at, student_full_name, student_admission_number, student_profile_id, student_avatar_path, room_number, block_name, category_name";

/** Active allocation for the signed-in student, used to auto-fill room/bed/block. */
export function useStudentSelf() {
  return useQuery({
    queryKey: ["student-self"],
    staleTime: 60_000,
    queryFn: async () => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) return null;
      const { data: s } = await supabase
        .from("students")
        .select("id, tenant_id, property_id")
        .eq("profile_id", u.user.id)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!s) return null;
      const { data: alloc } = await supabase
        .from("allocations")
        .select("id, bed_id, room_id, block_id, status")
        .eq("student_id", s.id)
        .is("deleted_at", null)
        .in("status", [
          "PENDING_AGREEMENT",
          "PENDING_PAYMENT",
          "ACTIVE",
          "NOTICE_GIVEN",
          "MOVE_OUT_INSPECTION",
        ])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return { ...s, allocation: alloc ?? null };
    },
  });
}

export function useComplaintCategories(propertyId: string | null | undefined) {
  return useQuery({
    queryKey: ["complaint-categories", propertyId],
    enabled: !!propertyId,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("complaint_categories")
        .select("*")
        .eq("property_id", propertyId!)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("display_order");
      if (error) throw error;
      return (data ?? []) as CategoryRow[];
    },
  });
}

interface ListOptions {
  propertyId?: string | null;
  studentId?: string | null;
  assignedTo?: string | null;
  includeUnassignedInProperty?: boolean;
}

export function useComplaints(opts: ListOptions) {
  const qc = useQueryClient();
  // Multiple components can mount useComplaints with the same propertyId at
  // once (e.g. the daily-brief page's own KPI query plus useRecentActivity's
  // internal one) — a channel name keyed only on propertyId collides between
  // instances and Supabase throws "cannot add postgres_changes callbacks...
  // after subscribe()" on the second .on() call against the already-
  // subscribed shared channel. Same fix as useGatePasses in ops.ts.
  const instanceId = useId();
  const key = ["complaints", opts];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      let q = supabase
        .from("v_complaints_feed")
        .select(COMPLAINT_FEED_COLUMNS)
        .order("created_at", { ascending: false });
      if (opts.studentId) q = q.eq("student_id", opts.studentId);
      if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
      if (opts.assignedTo) q = q.eq("assigned_to", opts.assignedTo);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as ComplaintWithRelations[];
    },
  });

  // Realtime: refetch when a complaint in this hook's scope changes. Always filtered server-side by
  // the narrowest scope (one column filter only): the student for student/parent views, else the
  // property for staff views. With neither there is no subscription at all: an unfiltered channel
  // would make Realtime RLS-check every complaint write in every tenant against this client.
  useEffect(() => {
    const filter = opts.studentId
      ? `student_id=eq.${opts.studentId}`
      : opts.propertyId
        ? `property_id=eq.${opts.propertyId}`
        : null;
    if (!filter) return;
    const batcher = createInvalidationBatcher(qc);
    const channel = supabase
      .channel(`complaints-${opts.studentId ?? opts.propertyId}-${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "complaints", filter }, () =>
        batcher.schedule([["complaints"]]),
      )
      .subscribe();
    return () => {
      batcher.cancel();
      supabase.removeChannel(channel);
    };
  }, [opts.studentId, opts.propertyId, qc, instanceId]);

  return query;
}

/**
 * Realtime for the property-scoped brief hooks below: one property-filtered channel per hook instance,
 * coalesced, refreshing only that hook's own key (not the whole ["complaints"] prefix).
 */
function useComplaintsPropertyLive(propertyId: string | null, queryKey: readonly unknown[]) {
  const qc = useQueryClient();
  const instanceId = useId();
  const keyJson = JSON.stringify(queryKey);
  useEffect(() => {
    if (!propertyId) return;
    const key = JSON.parse(keyJson) as unknown[];
    const batcher = createInvalidationBatcher(qc);
    const channel = supabase
      .channel(`complaints-brief-${propertyId}-${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "complaints",
          filter: `property_id=eq.${propertyId}`,
        },
        () => batcher.schedule([key]),
      )
      .subscribe();
    return () => {
      batcher.cancel();
      supabase.removeChannel(channel);
    };
  }, [propertyId, keyJson, qc, instanceId]);
}

/** Pending complaints shown on the warden brief (the soonest SLA first). */
const PENDING_PREVIEW_ROWS = 20;

/**
 * The property's pending (OPEN_COMPLAINT_STATUSES) complaints for the warden brief, filtered, sorted
 * (soonest SLA first) and limited in the database: `rows` is the first PENDING_PREVIEW_ROWS, `total` the
 * exact number pending. Replaces reading every complaint ever filed at the property (which PostgREST also
 * cut off at 1000 rows, oldest pending first to drop out). Keyed under "complaints" so every complaint
 * mutation that invalidates ["complaints"] refreshes it too.
 */
export function usePendingComplaints(propertyId: string | null) {
  const key = ["complaints", "brief-pending", propertyId] as const;
  useComplaintsPropertyLive(propertyId, key);
  return useQuery({
    queryKey: key,
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error, count } = await supabase
        .from("v_complaints_feed")
        .select(COMPLAINT_FEED_COLUMNS, { count: "exact" })
        .eq("property_id", propertyId ?? "")
        .in("status", [...OPEN_COMPLAINT_STATUSES])
        .order("sla_due_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(PENDING_PREVIEW_ROWS);
      if (error) throw error;
      const rows = (data ?? []) as unknown as ComplaintWithRelations[];
      return { rows, total: count ?? rows.length };
    },
  });
}

export interface ComplaintActivityRow {
  id: string;
  complaint_number: string;
  title: string;
  status: string;
  updated_at: string;
  resolved_at: string | null;
}

/** Upper bound on one day's complaint activity rows (far above a real day at one property). */
const TODAY_ACTIVITY_ROWS = 500;

/**
 * Complaints of the property updated or resolved since `sinceIso` (the start of the day the activity feed
 * shows), newest first, with only the columns the feed renders. Replaces filtering the property's full
 * complaint history in the browser.
 */
export function useComplaintActivitySince(propertyId: string | null, sinceIso: string) {
  const key = ["complaints", "activity-since", propertyId, sinceIso] as const;
  useComplaintsPropertyLive(propertyId, key);
  return useQuery({
    queryKey: key,
    enabled: !!propertyId,
    queryFn: async (): Promise<ComplaintActivityRow[]> => {
      const { data, error } = await supabase
        .from("v_complaints_feed")
        .select("id, complaint_number, title, status, updated_at, resolved_at")
        .eq("property_id", propertyId ?? "")
        .or(`updated_at.gte.${sinceIso},resolved_at.gte.${sinceIso}`)
        .order("updated_at", { ascending: false })
        .limit(TODAY_ACTIVITY_ROWS);
      if (error) throw error;
      return (data ?? []) as ComplaintActivityRow[];
    },
  });
}

interface PagedListOptions extends ListOptions {
  status?: string | null;
  categoryId?: string | null;
  blockId?: string | null;
  page: number;
  pageSize: number;
}

/**
 * Server-paginated variant for the Admin Complaints table specifically —
 * that page can realistically grow into the hundreds/thousands per property
 * over time, unlike `useComplaints`' other (bounded) consumers (a single
 * student's own complaints, a dashboard's recent-complaints widget), which
 * stay on the unpaginated hook above unchanged.
 */
export function useComplaintsPaged(opts: PagedListOptions) {
  const qc = useQueryClient();
  const instanceId = useId();
  const key = ["complaints-paged", opts];
  const query = useQuery({
    queryKey: key,
    enabled: !!opts.propertyId,
    queryFn: async () => {
      let q = supabase
        .from("v_complaints_feed")
        .select(COMPLAINT_FEED_COLUMNS, { count: "exact" })
        .order("created_at", { ascending: false })
        .range(opts.page * opts.pageSize, opts.page * opts.pageSize + opts.pageSize - 1);
      if (opts.studentId) q = q.eq("student_id", opts.studentId);
      if (opts.propertyId) q = q.eq("property_id", opts.propertyId);
      if (opts.assignedTo) q = q.eq("assigned_to", opts.assignedTo);
      if (opts.status) q = q.eq("status", opts.status);
      if (opts.categoryId) q = q.eq("category_id", opts.categoryId);
      if (opts.blockId) {
        if (opts.blockId === "none") q = q.is("block_id", null);
        else q = q.eq("block_id", opts.blockId);
      }
      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as unknown as ComplaintWithRelations[], total: count ?? 0 };
    },
  });

  useEffect(() => {
    // The query only runs with a property; never open an unfiltered whole-table channel.
    if (!opts.propertyId) return;
    const filter = `property_id=eq.${opts.propertyId}`;
    const batcher = createInvalidationBatcher(qc);
    const channel = supabase
      .channel(`complaints-paged-${opts.propertyId}-${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "complaints", filter }, () =>
        batcher.schedule([["complaints-paged"]]),
      )
      .subscribe();
    return () => {
      batcher.cancel();
      supabase.removeChannel(channel);
    };
  }, [opts.propertyId, qc, instanceId]);

  return query;
}

/** SLA countdown metadata for display. Never returns brand colors — status only. */
export function slaMeta(c: ComplaintRow): {
  label: string;
  tone: "ok" | "warn" | "breach" | "done";
} {
  if (["RESOLVED", "CLOSED", "CANCELLED"].includes(c.status)) {
    return { label: "Closed", tone: "done" };
  }
  const dueMs = new Date(c.sla_due_at).getTime() - Date.now();
  if (c.sla_breached_at || dueMs < 0) {
    const overdueMin = Math.round(-dueMs / 60000);
    return {
      label: `SLA breached ${formatMinutes(overdueMin)} ago`,
      tone: "breach",
    };
  }
  const mins = Math.round(dueMs / 60000);
  const tone = mins < 60 ? "warn" : "ok";
  return { label: `SLA in ${formatMinutes(mins)}`, tone };
}

/**
 * Human label for `complaints.resolved_by` — "Super Admin" when the resolver
 * is a platform super admin (they have no tenant `profiles` row worth
 * showing by name), otherwise their `profiles.full_name`. Shared by
 * ComplaintCard and the warden resolve dialog so both agree on the label.
 */
export function useResolvedByLabel(complaintId: string, resolvedBy: string | null | undefined) {
  return useQuery({
    queryKey: ["complaint-resolved-by-label", complaintId, resolvedBy],
    enabled: !!resolvedBy,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      if (!resolvedBy) return null;
      if (await isResolvedBySupport(complaintId, resolvedBy)) return "Super Admin";
      const { data } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", resolvedBy)
        .maybeSingle();
      return data?.full_name ?? null;
    },
  });
}

type ResolvedBySupportRpc = {
  rpc: (
    fn: "fn_complaint_resolved_by_support",
    args: { _complaint_id: string },
  ) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
};

/**
 * Whether a platform Super Admin resolved this complaint. The role helpers only answer a client
 * about itself (migration 20261208092700), so this asks fn_complaint_resolved_by_support, which
 * answers for a complaint the caller can read. Until that migration is deployed the function does
 * not exist (PGRST202 / 42883) and is_super_admin still answers about other users.
 */
async function isResolvedBySupport(complaintId: string, resolvedBy: string): Promise<boolean> {
  // Not in the generated DB types until they are regenerated after the migration.
  const untyped = supabase as unknown as ResolvedBySupportRpc;
  const { data, error } = await untyped.rpc("fn_complaint_resolved_by_support", {
    _complaint_id: complaintId,
  });
  if (!error) return data === true;
  if (error.code !== "PGRST202" && error.code !== "42883") return false;
  const legacy = await supabase.rpc("is_super_admin", { _user_id: resolvedBy });
  return legacy.data === true;
}

/**
 * A comment row from v_complaint_comments_feed. `author_role` is the sender's role as verified by the
 * database (stored by a trigger at insert time, derived for historical rows) — see 20261117090000.
 */
export type ComplaintCommentWithAuthor =
  Database["public"]["Views"]["v_complaint_comments_feed"]["Row"];

/**
 * Reads from `v_complaint_comments_feed` (see the 20260819120000 migration)
 * rather than the base `complaint_comments` table joined to `profiles`
 * client-side: besides sidestepping the missing-FK embedding issue that join
 * had, the view also nulls out `author_full_name` (and sets
 * `is_anonymous_author`) at the database level when the author is the
 * student on an anonymous complaint — so their name is never sent to the
 * client for masking, not just hidden in the UI. Staff replies are never
 * masked.
 */
export function useComplaintComments(complaintId: string | null) {
  return useQuery({
    queryKey: ["complaint-comments", complaintId],
    enabled: !!complaintId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("v_complaint_comments_feed")
        .select(
          "id, tenant_id, property_id, complaint_id, author_user_id, body, created_at, is_anonymous_author, author_full_name, author_role",
        )
        .eq("complaint_id", complaintId!)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/**
 * Whether the signed-in Admin holds the dedicated reopen-override permission (decided by the database,
 * per property). Only asked for RESOLVED/CLOSED complaints; shared by every row of a property via one key.
 * This only decides whether the button shows - fn_admin_reopen_complaint enforces it again.
 */
export function useCanOverrideReopen(
  complaint: Pick<ComplaintRow, "tenant_id" | "property_id" | "status">,
  /** false skips the check (e.g. a Warden, who can never hold the override). */
  enabled = true,
) {
  return useQuery({
    queryKey: ["complaint-reopen-override-permission", complaint.tenant_id, complaint.property_id],
    enabled: enabled && (complaint.status === "RESOLVED" || complaint.status === "CLOSED"),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("can_override_reopen_complaint", {
        _tenant_id: complaint.tenant_id,
        _property_id: complaint.property_id,
      });
      if (error) throw new Error(error.message);
      return data === true;
    },
  });
}

/** Exceptional Admin reopen: permission, reason and eligibility are all enforced in the database. */
export async function reopenComplaintWithOverride(complaintId: string, reason: string) {
  const { error } = await supabase.rpc("fn_admin_reopen_complaint", {
    p_complaint_id: complaintId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
}

function formatMinutes(m: number): string {
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h < 24) return rem ? `${h}h ${rem}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const hrem = h % 24;
  return hrem ? `${d}d ${hrem}h` : `${d}d`;
}
