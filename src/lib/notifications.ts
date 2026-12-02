import { useCallback, useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { isNoticeActive, useNowTick } from "@/lib/notice-time";

export type NoticeRow = Database["public"]["Tables"]["notices"]["Row"];
export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

interface ComplaintResolvedPayload {
  complaint_id?: string;
  complaint_number?: string;
  resolved_by_label?: string | null;
}

/** How long the "Complaint Resolved" toast stays up before auto-dismissing. */
const COMPLAINT_RESOLVED_TOAST_MS = 5500;

export function useMyNotifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["my-notifications"],
    queryFn: async () => {
      // Stored session: no Auth-server round-trip (RLS still limits rows to the caller's own).
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) return [] as NotificationRow[];
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("recipient_user_id", uid)
        .eq("channel", "IN_APP")
        // Read notifications are dismissed (deleted); the bell lists unread only.
        .is("read_at", null)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as NotificationRow[];
    },
  });

  useEffect(() => {
    // The channel is created inside an async callback, so the effect can be torn
    // down before `sub` is assigned. Without the `cancelled` guard the channel
    // leaks, and because supabase.channel() returns the existing channel for a
    // known topic, the next mount gets an already-subscribed channel and throws
    // "cannot add postgres_changes callbacks ... after subscribe()".
    let cancelled = false;
    let sub: ReturnType<typeof supabase.channel> | null = null;

    supabase.auth.getSession().then(({ data }) => {
      const uid = data.session?.user.id;
      if (!uid || cancelled) return;
      const topic = `notif-${uid}`;
      // A channel for this topic may already be subscribed (e.g. another
      // mounted instance of this hook, or a leftover from a fast remount) —
      // `.channel()` returns that same joined instance, and calling `.on()`
      // on an already-subscribed channel throws. Reuse it instead.
      const alreadyJoined = supabase.getChannels().some((c) => c.topic === `realtime:${topic}`);
      if (alreadyJoined) return;
      const channel = supabase
        .channel(topic)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "notifications",
            filter: `recipient_user_id=eq.${uid}`,
          },
          (payload) => {
            qc.invalidateQueries({ queryKey: ["my-notifications"] });

            // Newly-arrived "your complaint got resolved" notification — surface
            // it as a toast right away instead of making the admin dig into the
            // bell to notice it. Every other notification keeps its existing
            // bell-only behaviour.
            if (payload.eventType !== "INSERT") return;
            const row = payload.new as NotificationRow;
            if (row.event_type !== "COMPLAINT_RESOLVED") return;
            const info = (row.payload ?? {}) as ComplaintResolvedPayload;
            toast.success("Complaint Resolved", {
              description: `Your complaint has been resolved by ${info.resolved_by_label ?? "the team"}.`,
              duration: COMPLAINT_RESOLVED_TOAST_MS,
              action: info.complaint_id
                ? {
                    label: "View complaint →",
                    onClick: () =>
                      navigate({
                        to: "/admin/complaints",
                        search: { complaintId: info.complaint_id },
                      }),
                  }
                : undefined,
            });
          },
        )
        .subscribe();

      // Torn down while subscribing — drop it rather than orphaning the topic.
      if (cancelled) {
        supabase.removeChannel(channel);
        return;
      }
      sub = channel;
    });

    return () => {
      cancelled = true;
      if (sub) supabase.removeChannel(sub);
    };
  }, [qc, navigate]);

  return query;
}

/**
 * Reading a notification removes it: the row is deleted (RLS: the recipient's own
 * IN_APP rows only, policy "notifications recipient dismiss"). It is also stamped
 * read first, so it leaves the bell (which lists unread only) even where the delete
 * is not permitted yet; the delete then removes the stamped row.
 */
export async function dismissNotifications(ids: string[]) {
  if (!ids.length) return;
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in("id", ids);
  if (error) throw error;
  await supabase.from("notifications").delete().in("id", ids);
}

/**
 * "Mark all as read": dismisses the listed notifications and clears out any of the
 * caller's in-app notifications that were already read before reading meant deleting.
 * Only listed ids are touched among unread ones, so a notification that arrives while
 * the menu is open is not removed unseen.
 */
export async function dismissAllNotifications(ids: string[]) {
  await dismissNotifications(ids);
  const { data: sess } = await supabase.auth.getSession();
  const uid = sess.session?.user.id;
  if (!uid) return;
  await supabase
    .from("notifications")
    .delete()
    .eq("recipient_user_id", uid)
    .eq("channel", "IN_APP")
    .not("read_at", "is", null);
}

/** Opening the item a notification points to counts as reading it. */
export async function markNotificationRead(id: string) {
  await dismissNotifications([id]);
}

/**
 * @param includeAllStatuses Admin/composer views need to see and act on
 * DRAFT/SCHEDULED/CANCELLED notices too (e.g. to Cancel a scheduled one
 * before it fires); recipient-facing feeds must stay PUBLISHED-only, and never show a notice whose
 * `expires_at` has passed (the database job flips it to EXPIRED a few minutes later; until then it is
 * excluded here, and re-checked every 30 seconds while the page is open).
 */
export function useTenantNotices(
  tenantId: string | null | undefined,
  propertyId?: string | null,
  includeAllStatuses = false,
) {
  const qc = useQueryClient();
  const key = tenantId ?? propertyId ?? null;
  const now = useNowTick(30_000);
  const onlyActive = useCallback(
    (rows: NoticeRow[]) => (includeAllStatuses ? rows : rows.filter((n) => isNoticeActive(n, now))),
    [includeAllStatuses, now],
  );
  const query = useQuery({
    queryKey: ["notices", tenantId, propertyId, includeAllStatuses],
    select: onlyActive,
    enabled: !!(tenantId || propertyId),
    queryFn: async () => {
      let q = supabase
        .from("notices")
        .select("*")
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(50);
      if (!includeAllStatuses) {
        q = q
          .eq("status", "PUBLISHED")
          .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
      }
      if (tenantId) q = q.eq("tenant_id", tenantId);
      if (propertyId) q = q.eq("property_id", propertyId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as NoticeRow[];
    },
  });

  useEffect(() => {
    if (!key) return;
    const topic = `notices-${key}`;
    const alreadyJoined = supabase.getChannels().some((c) => c.topic === `realtime:${topic}`);
    if (alreadyJoined) return;
    const filter = tenantId ? `tenant_id=eq.${tenantId}` : `property_id=eq.${propertyId}`;
    const channel = supabase
      .channel(topic)
      .on("postgres_changes", { event: "*", schema: "public", table: "notices", filter }, () =>
        qc.invalidateQueries({ queryKey: ["notices"] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [key, tenantId, propertyId, qc]);

  return query;
}
