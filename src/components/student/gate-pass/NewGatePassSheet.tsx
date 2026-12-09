import { useRef, useState, type RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CalendarDays, Clock, Loader2, Send, type LucideIcon } from "lucide-react";
import { toast } from "sonner";

import { KycGateNotice } from "@/components/students/KycGateNotice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useKycComplete } from "@/lib/kyc";
import { createGatePass } from "@/lib/operations.functions";
import { cn, getErrorMessage } from "@/lib/utils";
import { randomHex, sha256Hex } from "./gate-pass-status";

const REASON_MIN = 3;
const TEXT_MAX = 200;

export interface NewGatePassSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  studentId: string;
}

/**
 * "New Gate Pass Request" form in a bottom sheet (mobile) / side sheet (desktop).
 * Same fields and createGatePass call as before; adds the expected-back > going-out
 * check that the gate_passes check constraint enforces anyway.
 */
export function NewGatePassSheet({ open, onOpenChange, studentId }: NewGatePassSheetProps) {
  const isMobile = useIsMobile();
  const qc = useQueryClient();
  const create = useServerFn(createGatePass);
  const { complete: kycComplete } = useKycComplete(studentId);

  const [reason, setReason] = useState("");
  const [destination, setDestination] = useState("");
  const [outDate, setOutDate] = useState("");
  const [outTime, setOutTime] = useState("");
  const [inDate, setInDate] = useState("");
  const [inTime, setInTime] = useState("");
  const outDateRef = useRef<HTMLInputElement>(null);
  const outTimeRef = useRef<HTMLInputElement>(null);
  const inDateRef = useRef<HTMLInputElement>(null);
  const inTimeRef = useRef<HTMLInputElement>(null);

  const outAt = outDate && outTime ? `${outDate}T${outTime}` : "";
  const inAt = inDate && inTime ? `${inDate}T${inTime}` : "";
  const outMs = outAt ? new Date(outAt).getTime() : Number.NaN;
  const inMs = inAt ? new Date(inAt).getTime() : Number.NaN;
  const trimmedReason = reason.trim();

  let hint: string | null = null;
  if (!trimmedReason) {
    hint = "Enter a reason to continue.";
  } else if (trimmedReason.length < REASON_MIN) {
    hint = `The reason needs at least ${REASON_MIN} characters.`;
  } else if (!outAt || !inAt) {
    hint =
      'Fill in both the date and time for "Going out" and "Expected back" — the Create Request button unlocks once all four are set.';
  } else if (Number.isNaN(outMs) || Number.isNaN(inMs)) {
    hint = "Check the dates and times — one of them is not valid.";
  } else if (inMs <= outMs) {
    hint = "Expected back must be later than the going-out date and time.";
  }

  const reset = () => {
    setReason("");
    setDestination("");
    setOutDate("");
    setOutTime("");
    setInDate("");
    setInTime("");
  };

  const createMut = useMutation({
    mutationFn: async () => {
      // A pass starts PENDING_WARDEN — not yet scannable, so this placeholder
      // hash is never shown; the details page issues the real token
      // (reissueGatePassQrToken) once the pass is approved.
      const token = randomHex(24);
      const hash = await sha256Hex(token);
      const trimmedDestination = destination.trim();
      return create({
        data: {
          student_id: studentId,
          reason: trimmedReason,
          destination: trimmedDestination || undefined,
          out_at: new Date(outAt).toISOString(),
          expected_in_at: new Date(inAt).toISOString(),
          qr_token_hash: hash,
        },
      });
    },
    onSuccess: () => {
      toast.success("Gate pass requested");
      reset();
      onOpenChange(false);
      void qc.invalidateQueries({ queryKey: ["my-passes"] });
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not create the request")),
  });

  const canSubmit = kycComplete && !createMut.isPending && hint === null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-5 overflow-y-auto",
          isMobile ? "max-h-[92dvh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="text-left">
          <SheetTitle>New Gate Pass Request</SheetTitle>
          <SheetDescription>
            Your request goes to the warden for approval. The QR appears once it is approved.
          </SheetDescription>
        </SheetHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) createMut.mutate();
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="gp-reason" className="text-sm text-foreground">
              Reason <span className="text-destructive">*</span>
            </label>
            <Input
              id="gp-reason"
              placeholder="Enter a reason to continue"
              value={reason}
              maxLength={TEXT_MAX}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="gp-destination" className="text-sm text-foreground">
              Destination (optional)
            </label>
            <Input
              id="gp-destination"
              placeholder="e.g. Home, Market"
              value={destination}
              maxLength={TEXT_MAX}
              onChange={(e) => setDestination(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <PickerField
              id="gp-out-date"
              label="Going out — date"
              type="date"
              value={outDate}
              onChange={setOutDate}
              inputRef={outDateRef}
              icon={CalendarDays}
              pickerLabel="Open date picker"
            />
            <PickerField
              id="gp-out-time"
              label="Going out — time"
              type="time"
              value={outTime}
              onChange={setOutTime}
              inputRef={outTimeRef}
              icon={Clock}
              pickerLabel="Open time picker"
            />
            <PickerField
              id="gp-in-date"
              label="Expected back — date"
              type="date"
              value={inDate}
              onChange={setInDate}
              inputRef={inDateRef}
              icon={CalendarDays}
              pickerLabel="Open date picker"
            />
            <PickerField
              id="gp-in-time"
              label="Expected back — time"
              type="time"
              value={inTime}
              onChange={setInTime}
              inputRef={inTimeRef}
              icon={Clock}
              pickerLabel="Open time picker"
            />
          </div>

          {hint ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {hint}
            </p>
          ) : null}
          {!kycComplete && <KycGateNotice message="Complete your KYC to request a gate pass." />}

          <Button type="submit" className="w-full rounded-2xl" size="lg" disabled={!canSubmit}>
            {createMut.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            Create Request
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function PickerField({
  id,
  label,
  type,
  value,
  onChange,
  inputRef,
  icon: Icon,
  pickerLabel,
}: {
  id: string;
  label: string;
  type: "date" | "time";
  value: string;
  onChange: (v: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  icon: LucideIcon;
  pickerLabel: string;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="text-sm text-foreground">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          ref={inputRef}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="pr-8 scheme-light dark:scheme-dark [&::-webkit-calendar-picker-indicator]:hidden"
        />
        <button
          type="button"
          onClick={() => inputRef.current?.showPicker?.()}
          aria-label={pickerLabel}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
