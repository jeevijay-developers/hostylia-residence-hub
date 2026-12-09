import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";

import { useChatThread } from "@/lib/chat-thread";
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
 * mark-read on load / new messages, and the same send guard and error toast.
 * The thread itself (newest page first, older pages on demand, realtime
 * inserts appended) comes from useChatThread (src/lib/chat-thread.ts).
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

  const thread = useChatThread(conversationId);
  const messagesQ: { data: WardenChatMessage[] | undefined; isLoading: boolean } = {
    data: thread.isLoading ? undefined : thread.messages,
    isLoading: thread.isLoading,
  };

  // Mark read on load / new messages (not when older messages are loaded)
  useEffect(() => {
    if (conversationId) void markFn({ data: { conversation_id: conversationId } });
  }, [conversationId, thread.newestMessageId, markFn]);

  const [body, setBody] = useState("");
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Stay at the newest message when one arrives; loading older ones keeps the reader's position.
  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight });
  }, [thread.newestMessageId]);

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

  const groups = useMemo(() => groupMessagesByDay(thread.messages), [thread.messages]);
  const canSend = !!body.trim() && !send.isPending && !!conversationId;

  return {
    openQ,
    conversationId,
    noWarden,
    messagesQ,
    /** Older messages exist beyond the loaded pages. */
    hasOlder: thread.hasOlder,
    isLoadingOlder: thread.isLoadingOlder,
    loadOlder: thread.loadOlder,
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
