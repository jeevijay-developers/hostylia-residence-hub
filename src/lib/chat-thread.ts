import { useEffect, useId, useMemo } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";

/**
 * One chat thread (warden panel and parent chat), newest messages first.
 *
 * The old thread queries read `.order("sent_at", { ascending: true }).limit(200)`: the FIRST 200 messages
 * ever, so once a conversation passed 200 messages new ones never appeared, and every realtime INSERT
 * refetched those 200 rows. Here:
 *   - page 1 = the newest CHAT_PAGE_SIZE messages (messages_conversation_sent_idx, sent_at DESC); older
 *     pages load on demand with a (sent_at, id) keyset cursor, so there are no gaps or repeats when new
 *     messages arrive between pages;
 *   - a realtime INSERT is appended to the cache (deduplicated by id; the sender's own insert also comes
 *     through realtime) instead of refetching;
 *   - `messages` is oldest -> newest for display.
 * The query key stays ["messages", conversationId], so existing invalidations keep working (an
 * invalidation refetches the loaded pages from the newest one down).
 */

export const CHAT_PAGE_SIZE = 50;

export interface ChatMessage {
  id: string;
  body: string | null;
  sender_user_id: string;
  sent_at: string;
  message_type: string;
}

type Cursor = { sentAt: string; id: string } | null;
type ThreadData = InfiniteData<ChatMessage[], Cursor>;

const realtimeMessageSchema = z.object({
  id: z.string(),
  conversation_id: z.string(),
  body: z.string().nullable(),
  sender_user_id: z.string(),
  sent_at: z.string(),
  message_type: z.string(),
  deleted_at: z.string().nullable().optional(),
});

function byTimeThenId(a: ChatMessage, b: ChatMessage) {
  const ta = Date.parse(a.sent_at);
  const tb = Date.parse(b.sent_at);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function useChatThread(conversationId: string | null) {
  const qc = useQueryClient();
  const instanceId = useId();

  const query = useInfiniteQuery({
    queryKey: ["messages", conversationId],
    enabled: !!conversationId,
    initialPageParam: null as Cursor,
    queryFn: async ({ pageParam }): Promise<ChatMessage[]> => {
      let q = supabase
        .from("messages")
        .select("id, body, sender_user_id, sent_at, message_type")
        .eq("conversation_id", conversationId ?? "")
        .is("deleted_at", null);
      if (pageParam) {
        // Strictly older than the oldest loaded message, ties on sent_at broken by id.
        const at = JSON.stringify(pageParam.sentAt);
        q = q.or(`sent_at.lt.${at},and(sent_at.eq.${at},id.lt.${pageParam.id})`);
      }
      const { data, error } = await q
        .order("sent_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(CHAT_PAGE_SIZE);
      if (error) throw error;
      return data ?? [];
    },
    getNextPageParam: (lastPage): Cursor | undefined => {
      if (lastPage.length < CHAT_PAGE_SIZE) return undefined;
      const oldest = lastPage[lastPage.length - 1];
      return oldest ? { sentAt: oldest.sent_at, id: oldest.id } : undefined;
    },
  });

  // Realtime: append new messages to the newest page instead of refetching the thread.
  useEffect(() => {
    if (!conversationId) return;
    let wasSubscribed = false;
    const channel = supabase
      .channel(`messages:${conversationId}:${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => {
          const parsed = realtimeMessageSchema.safeParse(payload.new);
          if (!parsed.success) {
            void qc.invalidateQueries({ queryKey: ["messages", conversationId] });
            return;
          }
          const m = parsed.data;
          if (m.deleted_at || m.conversation_id !== conversationId) return;
          qc.setQueryData<ThreadData>(["messages", conversationId], (prev) => {
            if (!prev) return prev;
            if (prev.pages.some((page) => page.some((x) => x.id === m.id))) return prev;
            const message: ChatMessage = {
              id: m.id,
              body: m.body,
              sender_user_id: m.sender_user_id,
              sent_at: m.sent_at,
              message_type: m.message_type,
            };
            const [first = [], ...rest] = prev.pages;
            return { ...prev, pages: [[message, ...first], ...rest] };
          });
        },
      )
      .subscribe((status) => {
        // A REconnected channel may have missed inserts while it was down (the first subscribe
        // happens alongside the initial load, so it needs no refetch).
        if (status !== "SUBSCRIBED") return;
        if (wasSubscribed) void qc.invalidateQueries({ queryKey: ["messages", conversationId] });
        wasSubscribed = true;
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, qc, instanceId]);

  const messages = useMemo(() => {
    const unique = new Map<string, ChatMessage>();
    for (const page of query.data?.pages ?? []) for (const m of page) unique.set(m.id, m);
    return [...unique.values()].sort(byTimeThenId);
  }, [query.data]);

  return {
    messages,
    /** Changes whenever a newer message arrives (not when older pages load): scroll / mark-read trigger. */
    newestMessageId: messages[messages.length - 1]?.id ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    hasOlder: query.hasNextPage,
    isLoadingOlder: query.isFetchingNextPage,
    loadOlder: () => {
      if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
    },
  };
}
