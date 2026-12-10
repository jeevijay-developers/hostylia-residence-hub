import { useState, type FormEvent } from "react";
import { Loader2, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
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
import type { PassWithStudent } from "./gate-format";

const REASON_MIN = 3;
const REASON_MAX = 300;

/**
 * Asks for the reason before a gate pass is rejected. fn_decide_gate_pass (B2) requires one
 * (GATE_REASON_REQUIRED), the mobile app asks for it too, and the student sees it on the pass.
 */
export function GateRejectReasonDialog({
  pass,
  isPending,
  onConfirm,
  onOpenChange,
}: {
  pass: PassWithStudent;
  isPending: boolean;
  onConfirm: (reason: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const trimmed = reason.trim();
  const error =
    trimmed.length < REASON_MIN
      ? `Write at least ${REASON_MIN} characters`
      : trimmed.length > REASON_MAX
        ? `Keep it under ${REASON_MAX} characters`
        : null;
  const name = pass.students?.full_name ?? "this student";

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitted(true);
    if (error) return;
    onConfirm(trimmed);
  }

  return (
    <Dialog open onOpenChange={(o) => (!o && isPending ? undefined : onOpenChange(o))}>
      <DialogContent className="max-w-sm">
        <form noValidate onSubmit={onSubmit} className="space-y-4">
          <DialogHeader className="text-left">
            <DialogTitle>Reject gate pass</DialogTitle>
            <DialogDescription>
              {`Tell ${name} why${pass.pass_number ? ` pass ${pass.pass_number}` : " this pass"} is not approved. They will see this reason.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="gate-reject-reason">Reason</Label>
            <Textarea
              id="gate-reject-reason"
              value={reason}
              maxLength={REASON_MAX}
              rows={3}
              autoFocus
              aria-invalid={isSubmitted && !!error}
              aria-describedby={isSubmitted && error ? "gate-reject-reason-error" : undefined}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: exams this week, parent has not confirmed"
            />
            {isSubmitted && error ? (
              <p id="gate-reject-reason-error" className="text-xs text-destructive">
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
            <Button type="submit" variant="destructive" disabled={isPending}>
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <XCircle className="size-4" aria-hidden />
              )}
              Reject pass
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
