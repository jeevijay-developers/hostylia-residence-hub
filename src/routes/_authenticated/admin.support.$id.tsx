import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  LifeBuoy,
  Loader2,
  MessagesSquare,
  Paperclip,
  Send,
  X,
} from "lucide-react";

import { DetailPageSkeleton } from "@/components/dashboard/DetailPageSkeleton";
import { ModuleCardTitle, ModulePageHeader } from "@/components/dashboard/ModuleHeader";
import {
  SupportCategoryPill,
  SupportPriorityPill,
  SupportStatusPill,
} from "@/components/support/SupportBadges";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatIstDateTime } from "@/lib/ist";
import { markNotificationRead } from "@/lib/notifications";
import { ticketReference } from "@/lib/support-display";
import { addSupportTicketMessage, closeSupportTicket } from "@/lib/support-ticket.functions";
import { useResolvedRole } from "@/lib/user-role";
import { cn, getErrorMessage } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/admin/support/$id")({
  head: () => ({ meta: [{ title: "Support ticket — Hostylia" }] }),
  component: AdminSupportTicketDetailPage,
});

function BackLink() {
  return (
    <Link
      to="/admin/support"
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to Support
    </Link>
  );
}

function AdminSupportTicketDetailPage() {
  const { id } = useParams({ from: "/_authenticated/admin/support/$id" });
  const { data: role } = useResolvedRole();
  const userId = role?.userId ?? null;
  const qc = useQueryClient();

  const ticketQ = useQuery({
    queryKey: ["support-ticket", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("support_tickets")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("We couldn't load this ticket. Please try again.");
      return data;
    },
  });

  const messagesQ = useQuery({
    queryKey: ["support-ticket-messages", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("support_ticket_messages")
        .select("id,author_id,message,created_at")
        .eq("ticket_id", id)
        .order("created_at", { ascending: true });
      if (error) throw new Error("We couldn't load the conversation. Please try again.");
      return data ?? [];
    },
  });

  // Mark this ticket's notifications read once the Admin actually opens it (the same
  // notifications / markNotificationRead mechanism the Topbar bell reads from). Best effort: a
  // failure here only leaves the bell's dot on.
  useEffect(() => {
    if (!userId) return;
    void supabase
      .from("notifications")
      .select("id")
      .eq("recipient_user_id", userId)
      .is("read_at", null)
      .eq("payload->>ticket_id", id)
      .then(({ data }) => {
        (data ?? []).forEach((n) => void markNotificationRead(n.id));
      });
  }, [id, userId]);

  const attachmentsQ = useQuery({
    queryKey: ["support-ticket-attachments", id, messagesQ.data?.map((m) => m.id)],
    enabled: !!messagesQ.data?.length,
    queryFn: async () => {
      const messageIds = (messagesQ.data ?? []).map((m) => m.id);
      const { data, error } = await supabase
        .from("documents")
        .select("id,owner_id,storage_bucket,storage_path,original_filename")
        .eq("owner_type", "SUPPORT_TICKET_MESSAGE")
        .in("owner_id", messageIds);
      if (error) throw new Error("We couldn't load the attachments.");
      return data ?? [];
    },
  });

  const [reply, setReply] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const addMessageFn = useServerFn(addSupportTicketMessage);
  const closeFn = useServerFn(closeSupportTicket);

  const refreshThread = () => {
    qc.invalidateQueries({ queryKey: ["support-ticket-messages", id] });
    qc.invalidateQueries({ queryKey: ["support-ticket-attachments", id] });
  };

  const sendReply = useMutation({
    mutationFn: async (): Promise<{ attachmentError: string | null }> => {
      if (!reply.trim()) throw new Error("Write a message first");
      const msg = await addMessageFn({
        data: { ticket_id: id, message: reply.trim(), is_internal_note: false },
      });
      // The message is saved at this point. An attachment that then fails is reported as such,
      // never as "the reply failed" — otherwise the Admin would send the same reply twice.
      if (!file || !ticketQ.data) return { attachmentError: null };
      const tenantId = ticketQ.data.tenant_id;
      const path = `${tenantId}/${id}/${msg.id}/${file.name}`;
      const { error: upErr } = await supabase.storage
        .from("support-ticket-attachments")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (upErr) return { attachmentError: upErr.message };
      const { error: docErr } = await supabase.from("documents").insert({
        tenant_id: tenantId,
        owner_type: "SUPPORT_TICKET_MESSAGE",
        owner_id: msg.id,
        document_type: "SUPPORT_ATTACHMENT",
        storage_bucket: "support-ticket-attachments",
        storage_path: path,
        original_filename: file.name,
        mime_type: file.type || "application/octet-stream",
        size_bytes: file.size,
        status: "AVAILABLE",
        verification_status: "NOT_REQUIRED",
        created_by: userId,
      });
      return { attachmentError: docErr ? docErr.message : null };
    },
    onSuccess: ({ attachmentError }) => {
      setReply("");
      setError(null);
      refreshThread();
      if (attachmentError) {
        // Keep the file selected so it can go with the next reply.
        toast.warning("Reply sent, but the attachment couldn't be uploaded", {
          description: "Send it again with your next reply.",
        });
      } else {
        setFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        toast.success("Reply sent");
      }
    },
    onError: (e) => setError(getErrorMessage(e, "Could not send the reply")),
  });

  const closeTicket = useMutation({
    mutationFn: () => closeFn({ data: { ticket_id: id } }),
    onSuccess: () => {
      toast.success("Ticket closed");
      qc.invalidateQueries({ queryKey: ["support-ticket", id] });
      qc.invalidateQueries({ queryKey: ["my-support-tickets"] });
      refreshThread();
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not close the ticket")),
  });

  async function openAttachment(bucket: string, path: string) {
    const { data, error: sErr } = await supabase.storage.from(bucket).createSignedUrl(path, 60);
    if (sErr || !data) {
      toast.error("Could not open the attachment");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener");
  }

  if (ticketQ.isLoading) {
    return (
      <div className="space-y-4">
        <BackLink />
        <DetailPageSkeleton />
      </div>
    );
  }
  if (ticketQ.isError || !ticketQ.data) {
    return (
      <div className="space-y-4">
        <BackLink />
        <div className="rounded-2xl border border-border/80 bg-card p-8 text-center" role="alert">
          <p className="text-sm text-foreground">
            {ticketQ.isError
              ? "We couldn't load this ticket. Please try again."
              : "This ticket doesn't exist or isn't yours to see."}
          </p>
          {ticketQ.isError ? (
            <Button variant="outline" className="mt-4" onClick={() => ticketQ.refetch()}>
              Try again
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  const ticket = ticketQ.data;
  const messages = messagesQ.data ?? [];

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <BackLink />

      <ModulePageHeader
        icon={LifeBuoy}
        title={ticket.subject}
        description={`${ticketReference(ticket.id)} · Raised ${formatIstDateTime(ticket.created_at)}`}
        actions={
          ticket.status === "RESOLVED" ? (
            <Button
              className="h-10 gap-2 rounded-xl px-4 font-semibold"
              onClick={() => closeTicket.mutate()}
              disabled={closeTicket.isPending}
              title="The issue is fixed — close the ticket"
            >
              {closeTicket.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              Close ticket
            </Button>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SupportStatusPill status={ticket.status} />
        <SupportPriorityPill priority={ticket.priority} />
        <SupportCategoryPill category={ticket.category} />
        <span className="text-xs text-muted-foreground">
          Last update {formatIstDateTime(ticket.updated_at)}
        </span>
      </div>

      {ticket.status === "RESOLVED" ? (
        <p className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-foreground">
          Support marked this as fixed. Close the ticket if it works for you, or reply if it
          doesn't.
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] xl:items-start">
        <div className="space-y-4">
          <Card className="rounded-2xl border-border/80 shadow-card-ambient">
            <CardHeader className="pb-3">
              <ModuleCardTitle icon={FileText} title="Description" />
            </CardHeader>
            <CardContent className="whitespace-pre-wrap text-sm text-foreground">
              {ticket.description}
            </CardContent>
          </Card>

          {ticket.status === "RESOLVED" || ticket.status === "CLOSED" ? (
            <Card className="rounded-2xl border-success/30 bg-success/5 shadow-card-ambient">
              <CardHeader className="pb-3">
                <ModuleCardTitle icon={CheckCircle2} title="Resolution" />
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Resolved by</p>
                    <p className="font-medium text-foreground">
                      {ticket.resolved_by ? "Hostylia support" : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Resolved at</p>
                    <p className="font-medium text-foreground">
                      {ticket.resolved_at ? formatIstDateTime(ticket.resolved_at) : "—"}
                    </p>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Resolution</p>
                  <p className="whitespace-pre-wrap text-foreground">
                    {ticket.resolution_note || "Not provided"}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <Card className="rounded-2xl border-border/80 shadow-card-ambient">
          <CardHeader className="pb-3">
            <ModuleCardTitle
              icon={MessagesSquare}
              title="Conversation"
              count={messagesQ.data ? messages.length : null}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            {messagesQ.isLoading ? (
              <div className="space-y-2" aria-busy="true" aria-label="Loading conversation">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-16 w-full rounded-xl" />
              </div>
            ) : messagesQ.isError ? (
              <div className="py-6 text-center" role="alert">
                <p className="text-sm text-muted-foreground">
                  We couldn't load the conversation. Please try again.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => messagesQ.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : messages.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">No replies yet.</p>
            ) : (
              <ul className="space-y-3">
                {messages.map((m) => {
                  const mine = m.author_id === userId;
                  const atts = (attachmentsQ.data ?? []).filter((a) => a.owner_id === m.id);
                  return (
                    <li
                      key={m.id}
                      className={cn(
                        "rounded-xl border p-3 text-sm",
                        mine
                          ? "ml-6 border-primary/20 bg-primary/5"
                          : "mr-6 border-border bg-muted/30",
                      )}
                    >
                      <p className="mb-1 text-xs font-medium text-muted-foreground">
                        {mine ? "You" : "Hostylia support"} · {formatIstDateTime(m.created_at)}
                      </p>
                      <p className="whitespace-pre-wrap text-foreground">{m.message}</p>
                      {atts.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => openAttachment(a.storage_bucket, a.storage_path)}
                          className="mt-2 flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          <Paperclip className="h-3 w-3" aria-hidden="true" /> {a.original_filename}
                        </button>
                      ))}
                    </li>
                  );
                })}
              </ul>
            )}

            {ticket.status !== "CLOSED" ? (
              <div className="space-y-3 border-t border-border/60 pt-4">
                <Textarea
                  rows={3}
                  value={reply}
                  maxLength={5000}
                  disabled={sendReply.isPending}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a reply…"
                  aria-label="Reply to support"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-w-0 rounded-lg"
                      disabled={sendReply.isPending}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{file ? file.name : "Attach screenshot"}</span>
                    </Button>
                    {file ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Remove attachment"
                        disabled={sendReply.isPending}
                        onClick={() => {
                          setFile(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                        }}
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    className="rounded-xl"
                    disabled={sendReply.isPending || !reply.trim()}
                    onClick={() => sendReply.mutate()}
                  >
                    {sendReply.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    Send reply
                  </Button>
                </div>
                {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
              </div>
            ) : (
              <p className="border-t border-border/60 pt-4 text-xs text-muted-foreground">
                This ticket is closed. Raise a new ticket if the problem comes back.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
