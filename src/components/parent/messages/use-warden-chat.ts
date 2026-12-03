import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  markConversationRead,
  openParentWardenConversation,
  sendMessage,
} from "@/lib/messaging.functions";

export interface WardenChatMessage {
  id: string;
  body: string | null;
  sender_user_id: string;
  sent_at: string;
  message_type: string;
}

export interface WardenChatDay {
  /** yyyy-MM-dd in local time. */
  key: string;
  /** Local midnight of that day (for the separator label). */
  date: Date;
  messages: WardenChatMessage[];
}

function localDayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function groupMessagesByDay(messages: WardenChatMessage[]): WardenChatDay[] {
  const groups: WardenChatDay[] = [];
  for (const m of messages) {
    const d = new Date(m.sent_at);
    const key = localDayKey(d);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.messages.push(m);
      continue;
    }
    groups.push({
      key,
      date: new Date(d.getFullYear(), d.getMonth(), d.getDate()),
      messages: [m],
    });
  }
  return groups;
}

/**
 * Data + realtime for the parent <-> warden chat about one child. Moved
 * verbatim from WardenChatThread: the same server functions
 * (openParentWardenConversation / sendMessage / markConversationRead), the
 * same query keys (["pw-conversation", studentId], ["messages", conversationId]),
 * the same realtime INSERT subscription, mark-read on load / new messages,
 * and the same send guard and error toast. Only presentation moved out.
 */
export function useWardenChat(studentId: string) {
  const qc = useQueryClient();
  const openFn = useServerFn(openParentWardenConversation);
  const sendFn = useServerFn(sendMessage);
  const markFn = useServerFn(markConversationRead);

  const openQ = useQuery({
    queryKey: ["pw-conversation", studentId],
    queryFn: () => openFn({ data: { student_id: studentId } }),
    staleTime: 60_000,
  });
  const conversationId = openQ.data?.conversation_id ?? null;
  const noWarden = !!openQ.data && openQ.data.warden_count === 0;

  const messagesQ = useQuery({
    queryKey: ["messages", conversationId],
    enabled: !!conversationId,
    queryFn: async (): Promise<WardenChatMessage[]> => {
      if (!conversationId) return [];
      const { data } = await supabase
        .from("messages")
        .select("id, body, sender_user_id, sent_at, message_type")
        .eq("conversation_id", conversationId)
        .is("deleted_at", null)
        .order("sent_at", { ascending: true })
        .limit(200);
      return (data ?? []) as WardenChatMessage[];
    },
  });

  // Realtime subscription
  useEffect(() => {
    if (!conversationId) return;
    const channel = supabase
      .channel(`messages:${conversationId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["messages", conversationId] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, qc]);

  // Mark read on load / new messages
  useEffect(() => {
    if (conversationId) void markFn({ data: { conversation_id: conversationId } });
  }, [conversationId, messagesQ.data?.length, markFn]);

  const [body, setBody] = useState("");
  const scrollerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight });
  }, [messagesQ.data?.length]);

  const send = useMutation({
    mutationFn: () => {
      if (!conversationId) throw new Error("Chat is not ready yet");
      return sendFn({ data: { conversation_id: conversationId, body: body.trim() } });
    },
    onSuccess: () => {
      setBody("");
      qc.invalidateQueries({ queryKey: ["messages", conversationId] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to send"),
  });

  const groups = useMemo(() => groupMessagesByDay(messagesQ.data ?? []), [messagesQ.data]);
  const canSend = !!body.trim() && !send.isPending && !!conversationId;

  return {
    openQ,
    conversationId,
    noWarden,
    messagesQ,
    groups,
    body,
    setBody,
    send,
    canSend,
    /** Same guard as before: only send a non-blank body once the conversation exists. */
    submit: () => {
      if (body.trim() && conversationId) send.mutate();
    },
    scrollerRef,
  };
}
