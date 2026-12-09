import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type Session = {
  id: string;
  reason: string;
  access_mode: string;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
};

/** How long after a support session ends the "recently ended" notice stays visible. */
const RECENTLY_ENDED_MS = 10 * 60_000;
/** Backup poll while the tab is visible; a refetch also runs on mount and on tab focus. */
const SUPPORT_SESSION_POLL_MS = 5 * 60_000;

/**
 * Shown app-wide whenever the current user is (or was recently) the target of
 * an impersonation session. Reads support_sessions filtered by RLS.
 *
 * The user id comes from the stored session (no Auth-server round-trip): it only picks which rows to
 * ask for, and RLS on support_sessions (target_user_id = auth.uid()) is what limits the result. Polls
 * every 5 minutes only while the tab is visible, plus on mount and whenever the tab regains focus,
 * instead of an Auth + database round-trip every 30 seconds from every open tab.
 */
export function ImpersonationBanner() {
  const { data, dataUpdatedAt } = useQuery({
    queryKey: ["support-sessions", "self"],
    staleTime: 60_000,
    refetchInterval: SUPPORT_SESSION_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<Session[]> => {
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) return [];
      const endedSince = new Date(Date.now() - RECENTLY_ENDED_MS).toISOString();
      const { data: rows, error } = await supabase
        .from("support_sessions")
        .select("id, reason, access_mode, started_at, expires_at, ended_at")
        .eq("target_user_id", uid)
        .or(`ended_at.is.null,ended_at.gt.${endedSince}`)
        .order("started_at", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (rows ?? []) as Session[];
    },
  });

  // Evaluated against the time of the last fetch, so the banner state matches what was read.
  const now = dataUpdatedAt || Date.now();
  const sessions = data ?? [];
  const active =
    sessions.find((s) => !s.ended_at && new Date(s.expires_at).getTime() > now) ?? null;
  const recentlyEnded = active
    ? null
    : (sessions.find(
        (s) => s.ended_at && now - new Date(s.ended_at).getTime() < RECENTLY_ENDED_MS,
      ) ?? null);

  if (active) {
    const expires = new Date(active.expires_at).toLocaleTimeString();
    return (
      <div className="sticky top-0 z-50 flex items-center gap-2 border-b-2 border-destructive bg-background bg-linear-to-b from-destructive/10 to-destructive/10 px-4 py-2 text-sm font-medium text-destructive">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <span>
          A Hostylia support agent is currently accessing your account (
          {active.access_mode.replace("_", " ").toLowerCase()}) until {expires}. Reason:{" "}
          {active.reason}
        </span>
      </div>
    );
  }
  if (recentlyEnded) {
    return (
      <div className="sticky top-0 z-50 flex items-center gap-2 border-b border-warning bg-background bg-linear-to-b from-warning/10 to-warning/10 px-4 py-2 text-sm text-foreground">
        <AlertTriangle className="h-4 w-4 shrink-0 text-warning" />
        <span>
          A Hostylia support session on your account ended at{" "}
          {new Date(recentlyEnded.ended_at ?? now).toLocaleTimeString()}. Review activity in your
          audit log if needed.
        </span>
      </div>
    );
  }
  return null;
}
