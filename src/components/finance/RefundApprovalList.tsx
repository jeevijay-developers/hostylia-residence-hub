import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CircleCheck, CircleX, Loader2, ShieldCheck } from "lucide-react";

import { RefundStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { FinanceCardTitle } from "@/components/hostel/finance/FinancePageHeader";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds, nameAndAdmissionEmbed } from "@/lib/student-finance-directory";
import { formatInr } from "@/lib/finance";
import { decideRefund, verifyRefundClearance } from "@/lib/finance.functions";
import { fullDate } from "@/lib/property-finance";
import { cn, getErrorMessage } from "@/lib/utils";

interface PendingRefund {
  id: string;
  refund_number: string;
  amount_paise: number;
  reason: string;
  status: string;
  initiated_at: string;
  student_id: string;
  students: { full_name: string; admission_number: string | null } | null;
}

type Decision = "APPROVED" | "REJECTED";

/** Move-out deposit refunds first wait for clearance (room, keys, damages), then for approval. */
const CLEARANCE_STATUS = "PENDING_VERIFICATION";

/**
 * Refunds waiting for a decision. A Hostel Admin sees both steps: deposit clearance and approval.
 * First-decision-wins, the role checks and the self-approval block (maker-checker) all live in
 * fn_verify_refund_clearance and fn_approve_refund (row-locked SECURITY DEFINER functions) — this only
 * shows the requests and forwards the decision; the server call can still fail (e.g. another admin
 * decided a moment ago, or you raised the request yourself).
 *
 * `clearanceOnly` (Warden with refund_verification): only the clearance step, and nothing at all while
 * no refund is waiting for it.
 */
export function RefundApprovalList({
  propertyId,
  clearanceOnly = false,
}: {
  propertyId: string;
  clearanceOnly?: boolean;
}) {
  const [pending, setPending] = useState<{ refund: PendingRefund; decision: Decision } | null>(
    null,
  );

  const q = useQuery({
    queryKey: ["refunds", propertyId, clearanceOnly ? "clearance" : "pending"],
    queryFn: async (): Promise<PendingRefund[]> => {
      const { data, error } = await supabase
        .from("refunds")
        .select(
          "id, refund_number, amount_paise, reason, status, initiated_at, student_id, students(full_name, admission_number)",
        )
        .eq("property_id", propertyId)
        .in("status", clearanceOnly ? [CLEARANCE_STATUS] : [CLEARANCE_STATUS, "PENDING_APPROVAL"])
        .order("initiated_at", { ascending: false });
      if (error) throw new Error("We couldn't load refund requests. Please try again.");
      // A finance-only Accountant reads no students rows (S3 / B25): names from the labels RPC.
      return fillStudentEmbeds(supabase, data ?? [], (r) => r.students, nameAndAdmissionEmbed);
    },
  });
  const rows = q.data ?? [];
  const onDecide = (refund: PendingRefund, decision: Decision) => setPending({ refund, decision });

  // The dialog lives in this card, so keep the card while a decision is open.
  if (clearanceOnly && rows.length === 0 && !q.isError && !pending) return null;

  return (
    <Card className="min-w-0 rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-3">
        <FinanceCardTitle
          icon={ShieldCheck}
          title={clearanceOnly ? "Refunds to clear" : "Refunds waiting for a decision"}
          count={q.data ? rows.length : null}
          description={
            clearanceOnly
              ? "Check the room, keys and damages, then confirm. A Hostel Admin approves the refund after you"
              : "Clear deposit refunds, then approve or reject. You can't approve a refund you raised"
          }
        />
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : q.isError ? (
          <div className="py-8 text-center" role="alert">
            <p className="text-sm text-muted-foreground">
              We couldn't load refund requests. Please try again.
            </p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}>
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center py-10 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">Nothing waiting for approval</p>
            <p className="mt-1 text-sm text-muted-foreground">
              New refund requests will appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Phones: one card per refund (the table would only scroll sideways). */}
            <ul className="space-y-3 md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="space-y-3 rounded-2xl border border-border/80 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono text-sm font-semibold text-foreground">
                        {r.refund_number}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Requested {fullDate(r.initiated_at)}
                      </p>
                    </div>
                    <span className="shrink-0 font-display text-lg font-semibold tabular-nums text-foreground">
                      {formatInr(r.amount_paise)}
                    </span>
                  </div>
                  <ResidentAvatar
                    id={r.student_id}
                    name={r.students?.full_name ?? "Unknown resident"}
                  />
                  <p className="break-words text-sm text-foreground">{r.reason}</p>
                  <RefundStatusPill status={r.status} />
                  <DecisionButtons refund={r} onDecide={onDecide} size="lg" />
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto md:block">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Refund</TableHead>
                    <TableHead>Resident</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="w-[1%] text-right">
                      <span className="sr-only">Decision</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <span className="block whitespace-nowrap font-mono text-xs font-medium text-foreground">
                          {r.refund_number}
                        </span>
                        <span className="block whitespace-nowrap text-xs text-muted-foreground">
                          {fullDate(r.initiated_at)}
                        </span>
                        <RefundStatusPill status={r.status} className="mt-1" />
                      </TableCell>
                      <TableCell>
                        <ResidentAvatar
                          id={r.student_id}
                          name={r.students?.full_name ?? "Unknown resident"}
                        />
                      </TableCell>
                      <TableCell className="max-w-[240px]">
                        <span className="line-clamp-2 text-sm text-foreground" title={r.reason}>
                          {r.reason}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
                        {formatInr(r.amount_paise)}
                      </TableCell>
                      <TableCell>
                        <DecisionButtons refund={r} onDecide={onDecide} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </CardContent>

      <RefundDecisionDialog
        refund={pending?.refund ?? null}
        decision={pending?.decision ?? "APPROVED"}
        onOpenChange={(open) => !open && setPending(null)}
      />
    </Card>
  );
}

function DecisionButtons({
  refund,
  onDecide,
  size = "sm",
}: {
  refund: PendingRefund;
  onDecide: (refund: PendingRefund, decision: Decision) => void;
  size?: "sm" | "lg";
}) {
  // Table rows keep the compact 32px buttons; cards use 40px tap targets.
  const btn = size === "lg" ? "h-10 flex-1 rounded-xl" : "h-8 rounded-lg";
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Button
        size="sm"
        variant="outline"
        className={cn(btn, "border-success/40 text-success hover:bg-success/10 hover:text-success")}
        onClick={() => onDecide(refund, "APPROVED")}
      >
        <CircleCheck className="h-4 w-4" aria-hidden="true" />
        {refund.status === CLEARANCE_STATUS ? "Confirm clearance" : "Approve"}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className={cn(
          btn,
          "border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive",
        )}
        onClick={() => onDecide(refund, "REJECTED")}
      >
        <CircleX className="h-4 w-4" aria-hidden="true" /> Reject
      </Button>
    </div>
  );
}

/** Approve / reject a refund, or confirm / reject its deposit clearance, depending on its status. */
function RefundDecisionDialog({
  refund,
  decision,
  onOpenChange,
}: {
  refund: PendingRefund | null;
  decision: Decision;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const decide = useServerFn(decideRefund);
  const verify = useServerFn(verifyRefundClearance);
  const [note, setNote] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const isReject = decision === "REJECTED";
  const isClearance = refund?.status === CLEARANCE_STATUS;

  useEffect(() => {
    setNote("");
    setIsSubmitted(false);
  }, [refund?.id, decision]);

  const m = useMutation({
    mutationFn: async () => {
      if (!refund) throw new Error("No refund selected");
      const notes = note.trim();
      if (isClearance) {
        await verify({
          data: { refund_id: refund.id, decision: isReject ? "REJECTED" : "VERIFIED", notes },
        });
      } else {
        await decide({ data: { refund_id: refund.id, decision, reason: notes } });
      }
    },
    onSuccess: () => {
      toast.success(
        isReject
          ? "Refund rejected"
          : isClearance
            ? "Clearance confirmed. The refund now needs approval"
            : "Refund approved",
      );
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record the decision")),
    // Also after an error: someone else may have decided first, and the row must not stay open for it.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["refunds"] });
      void qc.invalidateQueries({ queryKey: ["property-finance"] });
    },
  });

  // fn_approve_refund requires a reason (3-500 chars) for both approve and reject (maker-checker audit).
  // Confirming a clearance needs none.
  const isNoteRequired = isReject || !isClearance;
  const noteError =
    isNoteRequired && note.trim().length < 3 ? "Give a reason (at least 3 characters)" : null;
  const okLabel = isClearance ? "Confirm clearance" : "Approve refund";

  return (
    <Dialog open={!!refund} onOpenChange={(o) => (!o && m.isPending ? undefined : onOpenChange(o))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isReject ? (
              <CircleX className="h-5 w-5 text-destructive" aria-hidden="true" />
            ) : (
              <CircleCheck className="h-5 w-5 text-success" aria-hidden="true" />
            )}
            {isReject ? "Reject refund" : okLabel} {refund?.refund_number}
          </DialogTitle>
          <DialogDescription>
            {refund
              ? `${formatInr(refund.amount_paise)} to ${refund.students?.full_name ?? "this resident"}. ${
                  isReject
                    ? "The requester will see your reason."
                    : isClearance
                      ? "Confirm only after the room, keys and damages are checked. A Hostel Admin then approves the refund."
                      : "Once approved it can be processed and paid out. Your reason is kept with the decision."
                }`
              : null}
          </DialogDescription>
        </DialogHeader>
        {refund ? (
          <p className="rounded-xl border border-border/80 bg-muted/30 p-3 text-sm text-foreground">
            <span className="block text-xs font-medium text-muted-foreground">
              Requested because
            </span>
            {refund.reason}
          </p>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="refund-decision-note">
            {isNoteRequired ? "Reason" : "Note (optional)"}
            {isNoteRequired ? <span className="ml-0.5 text-destructive">*</span> : null}
          </Label>
          <Textarea
            id="refund-decision-note"
            rows={3}
            maxLength={500}
            value={note}
            disabled={m.isPending}
            aria-invalid={isSubmitted && !!noteError}
            onChange={(e) => setNote(e.target.value)}
          />
          {isSubmitted && noteError ? (
            <p className="text-xs font-medium text-destructive">{noteError}</p>
          ) : null}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" disabled={m.isPending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant={isReject ? "destructive" : "default"}
            disabled={m.isPending}
            onClick={() => {
              setIsSubmitted(true);
              if (!noteError) m.mutate();
            }}
          >
            {m.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isReject ? "Reject refund" : okLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
