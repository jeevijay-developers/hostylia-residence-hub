import type { ReactNode } from "react";
import { AlertCircle, Info, Loader2, RotateCw, Send, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import helpBanner from "@/assets/illustrations/help-banner.webp";
import { ChildAvatar, ChildHeaderCard, ParentNotice } from "@/components/parent/ui";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { useWardenChat, type WardenChatDay } from "./use-warden-chat";

const timeFormat = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Chat card height: fills most of the viewport, never too short on small phones. */
const CHAT_HEIGHT = "h-[70vh] min-h-[26rem] sm:h-[75vh]";

/**
 * Parent <-> warden chat about the selected child. All data, realtime,
 * mark-read and send logic lives in `useWardenChat` (unchanged from
 * WardenChatThread); this is only the chat layout.
 *
 * Desktop (`lg`): the chat fills the main column and a side column shows who
 * the chat is about and who reads it. Phones show the chat only.
 */
export function ParentMessagesScreen({ child, userId }: { child: ParentChild; userId: string }) {
  return (
    <ChatPageLayout child={child}>
      <ParentChatPanel child={child} userId={userId} />
    </ChatPageLayout>
  );
}

function ChatPageLayout({ child, children }: { child: ParentChild; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start lg:gap-6">
      <div className="min-w-0">{children}</div>
      <aside
        aria-label={t("parent.messages.aboutTitle")}
        className="hidden lg:flex lg:flex-col lg:gap-5"
      >
        <ChildHeaderCard child={child} />
        <ParentNotice
          icon={Info}
          tone="primary"
          title={t("parent.messages.aboutTitle")}
          body={t("parent.messages.aboutBody", { name: child.student_name })}
        />
      </aside>
    </div>
  );
}

function ParentChatPanel({ child, userId }: { child: ParentChild; userId: string }) {
  const { t } = useTranslation();
  const chat = useWardenChat(child.student_id);

  if (chat.openQ.isLoading) {
    return (
      <div className={cn(softCardClasses, CHAT_HEIGHT, "flex flex-col p-4")} aria-busy="true">
        <span className="sr-only" role="status">
          {t("parent.messages.loading")}
        </span>
        <div className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
        <div className="mt-6 flex-1 space-y-3">
          <Skeleton className="h-10 w-2/3 rounded-2xl" />
          <Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
          <Skeleton className="h-10 w-3/5 rounded-2xl" />
        </div>
        <Skeleton className="h-11 w-full rounded-full" />
      </div>
    );
  }

  if (chat.openQ.error) {
    return (
      <ParentNotice
        icon={AlertCircle}
        tone="danger"
        title={t("parent.messages.loadErrorTitle")}
        body={
          chat.openQ.error instanceof Error
            ? chat.openQ.error.message
            : t("parent.messages.loadErrorBody")
        }
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => void chat.openQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("parent.frame.retry")}
          </Button>
        }
      />
    );
  }

  if (chat.noWarden) {
    return (
      <ChatEmptyArt
        title={t("parent.messages.noWardenTitle")}
        body={t("parent.messages.noWarden")}
        className={cn(softCardClasses, "p-6")}
      />
    );
  }

  const messages = chat.messagesQ.data ?? [];

  return (
    <section
      aria-label={t("parent.messages.chatLabel", { name: child.student_name })}
      className={cn(softCardClasses, CHAT_HEIGHT, "flex flex-col overflow-hidden")}
    >
      <header className="flex items-center gap-3 border-b border-border/70 bg-muted/30 px-4 py-3">
        <ChildAvatar child={child} size="sm" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-sm font-semibold text-foreground">
            {child.student_name}
          </h2>
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            {t("parent.messages.headerSubtitle")}
          </p>
        </div>
      </header>

      <div
        ref={chat.scrollerRef}
        className="flex-1 overflow-y-auto px-3 py-4 sm:px-4"
        role="log"
        aria-live="polite"
        aria-label={t("parent.messages.historyLabel")}
      >
        {chat.messagesQ.isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-10 w-2/3 rounded-2xl" />
            <Skeleton className="ml-auto h-10 w-1/2 rounded-2xl" />
          </div>
        ) : messages.length === 0 ? (
          <ChatEmptyArt
            title={t("parent.messages.emptyTitle")}
            body={t("parent.messages.systemJoined")}
            className="h-full justify-center"
          />
        ) : (
          <>
            {chat.hasOlder && (
              <div className="mb-3 flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  disabled={chat.isLoadingOlder}
                  onClick={chat.loadOlder}
                >
                  {chat.isLoadingOlder && (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  )}
                  Load earlier messages
                </Button>
              </div>
            )}
            {chat.groups.map((group) => (
              <DayGroup key={group.key} group={group} currentUserId={userId} />
            ))}
          </>
        )}
      </div>

      <form
        className="flex items-center gap-2 border-t border-border/70 bg-card p-2.5 sm:p-3"
        onSubmit={(e) => {
          e.preventDefault();
          chat.submit();
        }}
      >
        <Input
          value={chat.body}
          onChange={(e) => chat.setBody(e.target.value)}
          placeholder={t("parent.messages.startPlaceholder")}
          aria-label={t("parent.messages.inputLabel")}
          className="min-h-11 rounded-full bg-muted/40"
        />
        <Button
          type="submit"
          size="icon"
          className="h-11 w-11 shrink-0 rounded-full"
          disabled={!chat.canSend}
          aria-label={t("common.send")}
        >
          {chat.send.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </form>
    </section>
  );
}

function DayGroup({ group, currentUserId }: { group: WardenChatDay; currentUserId: string }) {
  const { t } = useTranslation();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.round((today.getTime() - group.date.getTime()) / 86_400_000);
  const label =
    diffDays === 0
      ? t("parent.messages.today")
      : diffDays === 1
        ? t("parent.messages.yesterday")
        : dayFormat.format(group.date);

  return (
    <div className="space-y-1.5">
      <div className="my-3 flex justify-center">
        <span className="rounded-full bg-muted px-3 py-1 text-[11px] font-medium text-muted-foreground">
          {label}
        </span>
      </div>
      {group.messages.map((m) => {
        const isMine = m.sender_user_id === currentUserId;
        return (
          <div key={m.id} className={cn("flex", isMine ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "flex max-w-[82%] flex-col sm:max-w-[70%]",
                isMine ? "items-end" : "items-start",
              )}
            >
              <span className="sr-only">
                {isMine ? t("parent.messages.you") : t("parent.messages.warden")}:
              </span>
              <div
                className={cn(
                  "whitespace-pre-line break-words rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                  isMine
                    ? "rounded-br-md bg-primary text-primary-foreground"
                    : "rounded-bl-md border border-border/70 bg-muted text-foreground",
                )}
              >
                {m.body}
              </div>
              <time
                dateTime={m.sent_at}
                className="mt-1 px-1 text-[10px] tabular-nums text-muted-foreground"
              >
                {timeFormat.format(new Date(m.sent_at))}
              </time>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ChatEmptyArt({
  title,
  body,
  className,
}: {
  title: string;
  body: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-3 text-center", className)}>
      <img
        src={helpBanner}
        alt=""
        aria-hidden="true"
        width={720}
        height={474}
        decoding="async"
        draggable={false}
        className="pointer-events-none h-auto w-56 max-w-full select-none sm:w-64"
      />
      <p className="font-display text-base font-semibold text-foreground">{title}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{body}</p>
    </div>
  );
}
