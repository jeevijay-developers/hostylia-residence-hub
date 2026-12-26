import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Banknote, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInr } from "@/lib/finance";
import { recordManualRefundPayout } from "@/lib/finance.functions";
import { getErrorMessage } from "@/lib/utils";

/** Same limits as recordManualRefundPayout. */
const MIN_REFERENCE = 3;
const MAX_REFERENCE = 120;

export interface PayoutRefund {
  id: string;
  refund_number: string;
  amount_paise: number;
  students: { full_name: string } | null;
}

/**
 * Completes an approved refund of an offline payment (cash, cheque, bank transfer): staff pay the resident
 * outside the app, then record the reference here. Refunds of online payments never come here; only the
 * gateway completes those (fn_complete_refund refuses them too).
 */
export function RecordRefundPayoutDialog({
  refund,
  onOpenChange,
}: {
  refund: PayoutRefund | null;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const recordFn = useServerFn(recordManualRefundPayout);
  const [reference, setReference] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);

  useEffect(() => {
    setReference("");
    setIsSubmitted(false);
  }, [refund?.id]);

  const m = useMutation({
    mutationFn: async () => {
      if (!refund) throw new Error("No refund selected");
      return recordFn({ data: { refund_id: refund.id, reference: reference.trim() } });
    },
    onSuccess: () => {
      toast.success("Payout recorded. The refund is completed");
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record the payout")),
    // Also after an error: the refund may have moved to Processing, or someone else completed it.
    onSettled: () => {
      for (const key of ["refunds", "invoices", "payments", "property-finance"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  const referenceError =
    reference.trim().length < MIN_REFERENCE
      ? `Enter a reference (at least ${MIN_REFERENCE} characters)`
      : null;

  return (
    <Dialog open={!!refund} onOpenChange={(o) => (!o && m.isPending ? undefined : onOpenChange(o))}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setIsSubmitted(true);
            if (!referenceError && !m.isPending) m.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Banknote className="h-5 w-5 text-primary" aria-hidden="true" />
              Record payout for {refund?.refund_number}
            </DialogTitle>
            <DialogDescription>
              {refund
                ? `First pay ${formatInr(refund.amount_paise)} to ${refund.students?.full_name ?? "this resident"}. Then record it here. This completes the refund and cannot be undone.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="refund-payout-reference">
              Payout reference
              <span className="ml-0.5 text-destructive">*</span>
            </Label>
            <Input
              id="refund-payout-reference"
              value={reference}
              maxLength={MAX_REFERENCE}
              autoComplete="off"
              disabled={m.isPending}
              aria-invalid={isSubmitted && !!referenceError}
              aria-describedby="refund-payout-reference-help"
              onChange={(e) => setReference(e.target.value)}
            />
            <p id="refund-payout-reference-help" className="text-xs text-muted-foreground">
              Bank transaction ID, cheque number or cash voucher number.
            </p>
            {isSubmitted && referenceError ? (
              <p className="text-xs font-medium text-destructive" role="alert">
                {referenceError}
              </p>
            ) : null}
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={m.isPending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={m.isPending}>
              {m.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Record payout
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
