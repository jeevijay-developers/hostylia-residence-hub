import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Link2, Loader2, ShieldAlert, UserCheck, UserX } from "lucide-react";
import { z } from "zod";

import { ModuleCardTitle } from "@/components/dashboard/ModuleHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";

/**
 * Parent sign-in reviews (owner decision D-TAKEOVER, B24 migration 20261208092100).
 *
 * When someone signs in with a phone number that matches a guardian record already linked to a
 * DIFFERENT login, neither app re-links it (that would hand a child's data to whoever holds the
 * number now). fn_post_login_link opens a review here instead, audits it and notifies the Hostel
 * Admins (GUARDIAN_LINK_REVIEW). The admin checks with the family and either moves the guardian
 * record to the new login (RELINK) or dismisses the request; both need a reason and are audited.
 *
 * Reads: guardian_link_reviews (RLS: Super Admins, and Hostel Admins who are tenant-wide or scoped to a
 * property of one of the guardian's live children). Writes: only through
 * fn_resolve_guardian_link_review. Live: a postgres_changes subscription on the tenant's reviews
 * (the table is in supabase_realtime, B24; RLS decides which events arrive) refetches the list when
 * a review is opened, refreshed or decided anywhere. Renders nothing when there is nothing to review
 * or before B24.
 */

const reviewRowSchema = z.object({
  id: z.string().uuid(),
  guardian_id: z.string().uuid(),
  claimant_phone: z.string(),
  attempts: z.number().int(),
  created_at: z.string(),
  last_seen_at: z.string(),
  guardians: z
    .object({ full_name: z.string().nullable(), phone: z.string().nullable() })
    .nullable(),
});
type ReviewRow = z.infer<typeof reviewRowSchema>;
type Decision = "RELINK" | "DISMISS";

type UntypedClient = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (
        col: string,
        value: string,
      ) => {
        eq: (
          col: string,
          value: string,
        ) => {
          order: (
            col: string,
            opts: { ascending: boolean },
          ) => {
            limit: (n: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
          };
        };
      };
    };
  };
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; hint?: string | null } | null }>;
};

// Not in the generated DB types until they are regenerated after the migration is applied.
const db = supabase as unknown as UntypedClient;

const REVIEW_LIMIT = 20;

const HINT_MESSAGE: Record<string, string> = {
  REVIEW_REASON_REQUIRED: "Write a reason of at least 3 characters",
  REVIEW_REASON_TOO_LONG: "Keep the reason under 500 characters",
  REVIEW_NOT_FOUND: "This review no longer exists. Refresh the page.",
  REVIEW_NOT_OPEN: "Someone already resolved this review.",
  REVIEW_FORBIDDEN: "Only a Hostel Admin of this hostel can resolve it.",
  GUARDIAN_NOT_FOUND: "The guardian record was removed.",
  REVIEW_PHONE_MISMATCH:
    "The guardian's phone number was changed since this request, so it can't be moved to the new sign-in.",
};

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function GuardianLinkReviewCard({ tenantId }: { tenantId: string | null }) {
  const qc = useQueryClient();
  const queryKey = ["guardian-link-reviews", tenantId] as const;
  const [active, setActive] = useState<{ row: ReviewRow; decision: Decision } | null>(null);

  // New / refreshed / decided reviews (another admin, or a new sign-in attempt) show up live.
  useEffect(() => {
    if (!tenantId) return;
    const channel = supabase
      .channel(`guardian-link-reviews:${tenantId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "guardian_link_reviews",
          filter: `tenant_id=eq.${tenantId}`,
        },
        () => {
          void qc.invalidateQueries({ queryKey: ["guardian-link-reviews", tenantId] });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [tenantId, qc]);

  const reviewsQ = useQuery({
    queryKey,
    enabled: !!tenantId,
    queryFn: async (): Promise<ReviewRow[]> => {
      if (!tenantId) return [];
      const { data, error } = await db
        .from("guardian_link_reviews")
        .select(
          "id, guardian_id, claimant_phone, attempts, created_at, last_seen_at, guardians(full_name, phone)",
        )
        .eq("tenant_id", tenantId)
        .eq("status", "OPEN")
        .order("last_seen_at", { ascending: false })
        .limit(REVIEW_LIMIT);
      // Table not deployed yet (B24 pending) or not readable: nothing to show.
      if (error) return [];
      const parsed = z.array(reviewRowSchema).safeParse(data ?? []);
      return parsed.success ? parsed.data : [];
    },
  });

  const resolveMut = useMutation({
    mutationFn: async (v: { reviewId: string; decision: Decision; reason: string }) => {
      const { error } = await db.rpc("fn_resolve_guardian_link_review", {
        p_review_id: v.reviewId,
        p_decision: v.decision,
        p_reason: v.reason,
      });
      if (error) {
        throw new Error(
          HINT_MESSAGE[error.hint ?? ""] ?? "Couldn't save the decision. Please try again.",
        );
      }
    },
    onSuccess: (_d, v) => {
      toast.success(
        v.decision === "RELINK"
          ? "Guardian moved to the new sign-in"
          : "Request dismissed. The guardian stays on the current sign-in",
      );
      setActive(null);
      void qc.invalidateQueries({ queryKey: ["guardian-link-reviews"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save the decision."),
  });

  const rows = reviewsQ.data ?? [];
  if (rows.length === 0) return null;

  return (
    <Card className="rounded-2xl">
      <CardHeader className="pb-3">
        <ModuleCardTitle
          icon={ShieldAlert}
          title="Parent sign-ins to review"
          description="A phone number matched a guardian already linked to another login"
          count={rows.length}
        />
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.map((row) => (
          <div
            key={row.id}
            className="flex flex-col gap-3 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Link2 className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                <span className="truncate">{row.guardians?.full_name ?? "Guardian"}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {`New sign-in with ${row.claimant_phone} · ${
                  row.attempts > 1 ? `${row.attempts} attempts, last` : "requested"
                } ${formatWhen(row.last_seen_at)}`}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setActive({ row, decision: "DISMISS" })}
              >
                <UserX className="h-4 w-4" aria-hidden="true" />
                Dismiss
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setActive({ row, decision: "RELINK" })}
              >
                <UserCheck className="h-4 w-4" aria-hidden="true" />
                Move to new sign-in
              </Button>
            </div>
          </div>
        ))}
      </CardContent>

      {active ? (
        <ResolveReviewDialog
          key={`${active.row.id}-${active.decision}`}
          row={active.row}
          decision={active.decision}
          isPending={resolveMut.isPending}
          onConfirm={(reason) =>
            resolveMut.mutate({ reviewId: active.row.id, decision: active.decision, reason })
          }
          onOpenChange={(open) => {
            if (!open) setActive(null);
          }}
        />
      ) : null}
    </Card>
  );
}

function ResolveReviewDialog({
  row,
  decision,
  isPending,
  onConfirm,
  onOpenChange,
}: {
  row: ReviewRow;
  decision: Decision;
  isPending: boolean;
  onConfirm: (reason: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const trimmed = reason.trim();
  const error =
    trimmed.length < 3
      ? "Write at least 3 characters"
      : trimmed.length > 500
        ? "Keep it under 500 characters"
        : null;
  const name = row.guardians?.full_name ?? "this guardian";
  const isRelink = decision === "RELINK";

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitted(true);
    if (error) return;
    onConfirm(trimmed);
  }

  return (
    <Dialog open onOpenChange={(o) => (!o && isPending ? undefined : onOpenChange(o))}>
      <DialogContent className="max-w-md">
        <form noValidate onSubmit={onSubmit} className="space-y-4">
          <DialogHeader className="text-left">
            <DialogTitle>
              {isRelink ? "Move guardian to the new sign-in" : "Dismiss request"}
            </DialogTitle>
            <DialogDescription>
              {isRelink
                ? `${name}'s parent portal moves to the person who signed in with ${row.claimant_phone}. The previous login loses access to this child. Only do this after confirming with the family.`
                : `${name} stays linked to the current login. The person who signed in with ${row.claimant_phone} gets no access.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="guardian-review-reason">Reason (saved in the audit log)</Label>
            <Textarea
              id="guardian-review-reason"
              value={reason}
              maxLength={500}
              rows={3}
              autoFocus
              aria-invalid={isSubmitted && !!error}
              aria-describedby={isSubmitted && error ? "guardian-review-reason-error" : undefined}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                isRelink
                  ? "For example: father changed his number, confirmed on call"
                  : "For example: number not known to the family"
              }
            />
            {isSubmitted && error ? (
              <p id="guardian-review-reason-error" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={isRelink ? "default" : "destructive"}
              disabled={isPending}
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : isRelink ? (
                <UserCheck className="h-4 w-4" aria-hidden="true" />
              ) : (
                <UserX className="h-4 w-4" aria-hidden="true" />
              )}
              {isRelink ? "Move guardian" : "Dismiss"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
