import { useEffect, useRef, useState } from "react";
import { Info, Loader2, MessageSquare, MessagesSquare, RotateCw, Send } from "lucide-react";
import { toast } from "sonner";

import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { ComplaintWithRelations } from "@/lib/complaint";
import { cn } from "@/lib/utils";
import { complaintCommentSchema } from "@/schemas/complaint";
import { formatShortDateTime } from "../complaint-format";
import { useAddComplaintComment, useComplaintComments } from "../queries";
import { useAuthUserId } from "./queries";

/** Comments are not in the realtime publication, so poll while the page is open. */
const COMMENTS_POLL_MS = 30_000;
const MAX_COMMENT_LENGTH = 2000;

const ROLE_LABEL: Record<string, string> = {
  WARDEN: "Warden",
  ADMIN: "Hostel admin",
  HOSTEL_ADMIN: "Hostel admin",
  SUPER_ADMIN: "Hostylia support",
  ACCOUNTANT: "Accounts team",
};

export interface ComplaintConversationProps {
  complaint: Pick<ComplaintWithRelations, "id" | "tenant_id" | "property_id" | "status">;
  /** Student may post (complaints edit permission + verified KYC). */
  canWrite: boolean;
  /** Bumped by the header menu's "Add comment" to open + focus the composer. */
  focusRequest: number;
}

export function ComplaintConversation({
  complaint,
  canWrite,
  focusRequest,
}: ComplaintConversationProps) {
  const commentsQ = useComplaintComments(complaint.id);
  const userQ = useAuthUserId();
  const addComment = useAddComplaintComment(complaint);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  // Set when the composer closes while focus is inside it (Cancel / Send), so
  // focus moves to the "Add Comment" button instead of falling to <body>.
  const shouldRestoreFocus = useRef(false);
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { refetch } = commentsQ;
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refetch();
    }, COMMENTS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [refetch]);

  const openComposer = () => {
    setIsComposerOpen(true);
    setFocusTick((t) => t + 1);
  };

  useEffect(() => {
    if (focusRequest > 0 && canWrite) {
      setIsComposerOpen(true);
      setFocusTick((t) => t + 1);
    }
  }, [focusRequest, canWrite]);

  useEffect(() => {
    if (focusTick === 0) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusTick]);

  const closeComposer = () => {
    shouldRestoreFocus.current = true;
    setIsComposerOpen(false);
  };

  useEffect(() => {
    if (isComposerOpen || !shouldRestoreFocus.current) return;
    shouldRestoreFocus.current = false;
    addButtonRef.current?.focus();
  }, [isComposerOpen]);

  const submit = () => {
    const parsed = complaintCommentSchema.safeParse({ body });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Write a message");
      return;
    }
    setError(null);
    addComment.mutate(
      { body: parsed.data.body },
      {
        onSuccess: () => {
          setBody("");
          closeComposer();
          toast.success("Comment sent to the hostel team");
        },
        onError: (e) => toast.error(e.message),
      },
    );
  };

  const comments = commentsQ.data ?? [];
  const myId = userQ.data ?? null;
  const isTerminal = complaint.status === "CLOSED" || complaint.status === "CANCELLED";

  return (
    <section aria-labelledby="complaint-conversation-heading" className="space-y-4">
      <div className={cn(softCardClasses, "p-5 sm:p-6")}>
        <h2
          id="complaint-conversation-heading"
          className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-foreground"
        >
          <MessagesSquare className="h-5 w-5 text-primary" aria-hidden="true" />
          Conversation
          {comments.length > 0 ? (
            <span className="text-sm font-medium text-muted-foreground">({comments.length})</span>
          ) : null}
        </h2>

        {commentsQ.isPending ? (
          <div className="mt-4 space-y-3" aria-busy="true">
            <Skeleton className="h-14 w-3/4 rounded-2xl" />
            <Skeleton className="ml-auto h-12 w-2/3 rounded-2xl" />
          </div>
        ) : commentsQ.isError && comments.length === 0 ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <p>We couldn't load the messages.</p>
            <Button type="button" variant="outline" onClick={() => void commentsQ.refetch()}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </Button>
          </div>
        ) : comments.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No messages yet. Updates from the hostel team will appear here.
          </p>
        ) : (
          <ol className="mt-4 space-y-3" aria-label="Messages">
            {comments.map((m) => {
              const isMine =
                (myId !== null && m.author_user_id === myId) || m.author_role === "STUDENT";
              const sender = isMine
                ? "You"
                : m.author_full_name?.trim() ||
                  (m.author_role ? ROLE_LABEL[m.author_role] : undefined) ||
                  "Hostel team";
              const roleLabel =
                !isMine && m.author_role ? (ROLE_LABEL[m.author_role] ?? null) : null;
              return (
                <li
                  key={m.id ?? `${m.created_at}-${m.body}`}
                  className={cn("flex", isMine ? "justify-end" : "justify-start")}
                >
                  <div
                    className={cn(
                      "max-w-[85%] rounded-2xl px-4 py-2.5 sm:max-w-[75%]",
                      isMine
                        ? "rounded-br-md bg-primary text-primary-foreground"
                        : "rounded-bl-md border border-border bg-muted/50 text-foreground",
                    )}
                  >
                    <p
                      className={cn(
                        "flex flex-wrap items-center gap-x-1.5 text-xs font-semibold",
                        isMine ? "text-primary-foreground/90" : "text-foreground",
                      )}
                    >
                      {sender}
                      {roleLabel && roleLabel !== sender ? (
                        <span className="font-normal text-muted-foreground">· {roleLabel}</span>
                      ) : null}
                    </p>
                    <p className="mt-1 whitespace-pre-line break-words text-sm">{m.body}</p>
                    <p
                      className={cn(
                        "mt-1 text-right text-[11px] tabular-nums",
                        isMine ? "text-primary-foreground/80" : "text-muted-foreground",
                      )}
                    >
                      {m.created_at ? (
                        <time dateTime={m.created_at}>{formatShortDateTime(m.created_at)}</time>
                      ) : null}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {canWrite ? (
        isComposerOpen ? (
          <form
            className={cn(softCardClasses, "space-y-3 p-4 sm:p-5")}
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label
              htmlFor="complaint-comment-body"
              className="text-sm font-semibold text-foreground"
            >
              Your message to the hostel team
            </label>
            <Textarea
              id="complaint-comment-body"
              ref={textareaRef}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (error) setError(null);
              }}
              rows={3}
              maxLength={MAX_COMMENT_LENGTH}
              placeholder="Share an update or ask about the progress"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "complaint-comment-error" : undefined}
              disabled={addComment.isPending}
            />
            {error ? (
              <p id="complaint-comment-error" role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  closeComposer();
                  setError(null);
                }}
                disabled={addComment.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={addComment.isPending || !body.trim()}>
                {addComment.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                Send
              </Button>
            </div>
          </form>
        ) : (
          <div
            className={cn(
              softCardClasses,
              "flex flex-col gap-3 border-primary/20 bg-primary/5 p-4 min-[360px]:flex-row min-[360px]:items-center sm:p-5",
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <Info className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-foreground">
                  {isTerminal ? "Something to add?" : "Need an update?"}
                </p>
                <p className="text-sm text-muted-foreground">Add a comment for the hostel team.</p>
              </div>
            </div>
            <Button
              ref={addButtonRef}
              type="button"
              variant="outline"
              size="pill"
              className="shrink-0 self-start min-[360px]:self-auto border-primary/40 bg-card text-primary hover:bg-primary/10 hover:text-primary"
              onClick={openComposer}
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              Add Comment
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}
