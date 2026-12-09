import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CircleCheck, CircleX, Loader2, ShieldCheck } from "lucide-react";

import { ResidentAvatar } from "@/components/finance/FinanceStatusPills";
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
import { decideRefund } from "@/lib/finance.functions";
import { fullDate } from "@/lib/property-finance";
import { getErrorMessage } from "@/lib/utils";

interface PendingRefund {
  id: string;
  refund_number: string;
  amount_paise: number;
  reason: string;
  initiated_at: string;
  student_id: string;
  students: { full_name: string; admission_number: string | null } | null;
}

type Decision = "APPROVED" | "REJECTED";

/**
 * Hostel-Admin refund approval queue. First-decision-wins, the role check and
 * the self-approval block (maker-checker) all live in fn_approve_refund (a
 * row-locked SECURITY DEFINER function) — this only shows the requests and
 * forwards the decision; the server call can still fail (e.g. another admin
 * decided a moment ago, or you raised the request yourself).
 */
export function RefundApprovalList({ propertyId }: { propertyId: string }) {
  const [pending, setPending] = useState<{ refund: PendingRefund; decision: Decision } | null>(
    null,
  );

  const q = useQuery({
    queryKey: ["refunds", propertyId, "pending"],
    queryFn: async (): Promise<PendingRefund[]> => {
      const { data, error } = await supabase
        .from("refunds")
        .select(
          "id, refund_number, amount_paise, reason, initiated_at, student_id, students(full_name, admission_number)",
        )
        .eq("property_id", propertyId)
        .eq("status", "PENDING_APPROVAL")
        .order("initiated_at", { ascending: false });
      if (error) throw new Error("We couldn't load refund requests. Please try again.");
      // A finance-only Accountant reads no students rows (S3 / B25): names from the labels RPC.
      return fillStudentEmbeds(supabase, data ?? [], (r) => r.students, nameAndAdmissionEmbed);
    },
  });
  const rows = q.data ?? [];

  return (
    <Card className="min-w-0 rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-3">
        <FinanceCardTitle
          icon={ShieldCheck}
          title="Pending refund approvals"
          count={q.data ? rows.length : null}
          description="Approve or reject refunds raised by staff — you can't decide your own"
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
          <div className="overflow-x-auto">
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
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-lg border-success/40 text-success hover:bg-success/10 hover:text-success"
                          onClick={() => setPending({ refund: r, decision: "APPROVED" })}
                        >
                          <CircleCheck className="h-4 w-4" aria-hidden="true" /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-lg border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setPending({ refund: r, decision: "REJECTED" })}
                        >
                          <CircleX className="h-4 w-4" aria-hidden="true" /> Reject
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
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
  const [note, setNote] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const isReject = decision === "REJECTED";

  useEffect(() => {
    setNote("");
    setIsSubmitted(false);
  }, [refund?.id, decision]);

  const m = useMutation({
    mutationFn: async () => {
      if (!refund) throw new Error("No refund selected");
      return decide({ data: { refund_id: refund.id, decision, reason: note.trim() } });
    },
    onSuccess: () => {
      toast.success(isReject ? "Refund rejected" : "Refund approved");
      qc.invalidateQueries({ queryKey: ["refunds"] });
      qc.invalidateQueries({ queryKey: ["property-finance"] });
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record the decision")),
  });

  // fn_approve_refund requires a reason (3-500 chars) for both approve and reject (maker-checker audit).
  const noteError = note.trim().length < 3 ? "Give a reason (at least 3 characters)" : null;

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
            {isReject ? "Reject" : "Approve"} refund {refund?.refund_number}
          </DialogTitle>
          <DialogDescription>
            {refund
              ? `${formatInr(refund.amount_paise)} to ${refund.students?.full_name ?? "this resident"}. ${
                  isReject
                    ? "The requester will see your reason."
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
            Reason
            <span className="ml-0.5 text-destructive">*</span>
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
            {isReject ? "Reject refund" : "Approve refund"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
