import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Ban,
  Check,
  ChevronsUpDown,
  FilePen,
  FilePlus2,
  Info,
  Loader2,
  Lock,
  ReceiptIndianRupee,
} from "lucide-react";

import { InvoiceStatusPill } from "@/components/finance/FinanceStatusPills";

import type { InvoiceRow } from "@/components/finance/InvoiceTable";
import { DATE_INPUT_CLASS } from "@/components/hostel/students/StudentChargeFields";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds } from "@/lib/student-finance-directory";
import { formatInr } from "@/lib/finance";
import { createManualInvoice, editInvoice, voidInvoice } from "@/lib/finance.functions";
import { BILLED_COMPONENT_TYPES } from "@/lib/fee-plan-display";
import { isInvoiceEditable, isInvoicePayable } from "@/lib/invoice-display";
import { readAllPages } from "@/lib/paged-read";
import { fullDate } from "@/lib/property-finance";
import { cn, getErrorMessage } from "@/lib/utils";
import { createInvoiceSchema, editInvoiceSchema } from "@/schemas/finance";

function isoDay(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
const todayIso = () => isoDay(new Date());
const monthStartIso = () => {
  const d = new Date();
  return isoDay(new Date(d.getFullYear(), d.getMonth(), 1));
};
const monthEndIso = () => {
  const d = new Date();
  return isoDay(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};

interface EligibleAllocation {
  id: string;
  fee_plan_id: string;
  students: { full_name: string; admission_number: string } | null;
  rooms: { room_number: string } | null;
  beds: { code: string } | null;
  fee_plan: { id: string; name: string; grace_period_days: number };
}

function roomBedText(rooms: { room_number: string } | null, beds: { code: string } | null) {
  return (
    [
      rooms?.room_number ? `Room ${rooms.room_number}` : null,
      beds?.code ? `Bed ${beds.code}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || "No bed"
  );
}

/**
 * Active allocations that can be invoiced: an ACTIVE student on an ACTIVE stay
 * with an active fee plan. `allocations.fee_plan_id` has no FK to fee_plans, so
 * plans are fetched in a second pass and merged (same workaround as elsewhere).
 */
function useEligibleAllocations(propertyId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["invoice-eligible-allocations", propertyId],
    enabled,
    queryFn: async (): Promise<EligibleAllocation[]> => {
      // Every page: a single read stopped at PostgREST's 1000-row limit (residents past it could
      // not be invoiced from here).
      const { data: allocs, error } = await readAllPages((from, to) =>
        supabase
          .from("allocations")
          .select(
            "id, fee_plan_id, student_id, students(full_name, admission_number, status), rooms(room_number), beds(code)",
          )
          .eq("property_id", propertyId)
          .eq("status", "ACTIVE")
          .not("fee_plan_id", "is", null)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      );
      if (error) throw new Error("We couldn't load active residents. Please try again.");
      // A finance-only Accountant reads no students rows (S3 / B25): fill them from the labels RPC.
      const withStudents = await fillStudentEmbeds(
        supabase,
        allocs,
        (r) => r.students,
        (l) => ({ full_name: l.full_name, admission_number: l.admission_number, status: l.status }),
      );
      const active = withStudents.filter((r) => r.students?.status === "ACTIVE");
      const planIds = Array.from(
        new Set(active.map((r) => r.fee_plan_id).filter((id): id is string => !!id)),
      );
      if (planIds.length === 0) return [];
      const { data: plans, error: plansErr } = await supabase
        .from("fee_plans")
        .select("id, name, grace_period_days")
        .in("id", planIds)
        .eq("status", "ACTIVE")
        .is("deleted_at", null);
      if (plansErr) throw new Error("We couldn't load fee plans. Please try again.");
      const planMap = new Map((plans ?? []).map((p) => [p.id, p]));
      const out: EligibleAllocation[] = [];
      for (const r of active) {
        const plan = r.fee_plan_id ? planMap.get(r.fee_plan_id) : undefined;
        if (!plan || !r.fee_plan_id) continue;
        out.push({
          id: r.id,
          fee_plan_id: r.fee_plan_id,
          students: r.students,
          rooms: r.rooms,
          beds: r.beds,
          fee_plan: plan,
        });
      }
      return out;
    },
  });
}

/**
 * The amount an invoice for this plan will carry — the same rollup
 * createManualInvoice and fn_generate_invoices do (billed component types +
 * tax). Display only; the server computes and stores the real figure.
 */
function usePlanInvoiceAmount(feePlanId: string | null) {
  return useQuery({
    queryKey: ["fee-plan-invoice-amount", feePlanId],
    enabled: !!feePlanId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("fee_plan_components")
        .select("amount_paise, is_taxable, tax_rate_basis_points, component_type")
        .eq("fee_plan_id", feePlanId ?? "")
        .eq("is_active", true);
      if (error) throw new Error("Couldn't work out the amount.");
      let subtotal = 0;
      let tax = 0;
      for (const c of data ?? []) {
        if (!BILLED_COMPONENT_TYPES.some((t) => t === c.component_type)) continue;
        subtotal += c.amount_paise;
        if (c.is_taxable) tax += Math.floor((c.amount_paise * c.tax_rate_basis_points) / 10000);
      }
      return { subtotal, tax, total: subtotal + tax };
    },
  });
}

type FieldErrors = Partial<
  Record<"allocation" | "periodStart" | "periodEnd" | "dueDate" | "notes", string>
>;

/**
 * Create invoice and Edit invoice — one form, the same fields in both modes
 * (resident & bed, billing period, amount, status, due date, notes), matching
 * the invoice table's columns. Issued invoices are never silently edited: on
 * Edit the resident, billing period and amount are shown locked, and only the
 * due date and notes can change (editInvoice). Amount corrections = void + create.
 *
 * Status is never typed in: it follows the money. A new invoice starts as
 * Payment pending; recording a payment makes it Partially paid or Paid;
 * voiding makes it Cancelled; the nightly job marks unpaid ones Overdue. So
 * the Status field offers those actions instead of a dropdown — a "Paid"
 * status with no payment behind it would break the books.
 */
export function InvoiceFormDialog({
  open,
  onOpenChange,
  propertyId,
  invoice,
  onSaved,
  onRecordPayment,
  onVoid,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId: string;
  /** Present in edit mode. */
  invoice?: InvoiceRow | null;
  onSaved: () => void;
  /** Edit mode: change the status by recording a (part) payment. */
  onRecordPayment?: () => void;
  /** Edit mode: change the status to Cancelled. */
  onVoid?: () => void;
}) {
  const isEdit = !!invoice;
  const createFn = useServerFn(createManualInvoice);
  const editFn = useServerFn(editInvoice);

  const [allocationId, setAllocationId] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [periodStart, setPeriodStart] = useState(monthStartIso);
  const [periodEnd, setPeriodEnd] = useState(monthEndIso);
  const [dueDate, setDueDate] = useState(todayIso);
  const [notes, setNotes] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);

  // Each open starts from the invoice being edited, or a blank create form.
  useEffect(() => {
    if (!open) return;
    setAllocationId("");
    setPickerOpen(false);
    setPeriodStart(invoice?.billing_period_start ?? monthStartIso());
    setPeriodEnd(invoice?.billing_period_end ?? monthEndIso());
    setDueDate(invoice?.due_date ?? todayIso());
    setNotes(invoice?.notes ?? "");
    setIsSubmitted(false);
  }, [open, invoice]);

  const allocationsQ = useEligibleAllocations(propertyId, open && !isEdit);
  const allocations = allocationsQ.data ?? [];
  const selected = allocations.find((a) => a.id === allocationId) ?? null;
  const amountQ = usePlanInvoiceAmount(isEdit ? null : (selected?.fee_plan_id ?? null));

  const validation = useMemo(() => {
    const errors: FieldErrors = {};
    if (isEdit) {
      const parsed = editInvoiceSchema.safeParse({
        invoice_id: invoice?.id ?? "",
        due_date: dueDate,
        notes,
      });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          if (issue.path[0] === "due_date") errors.dueDate = "Choose a due date";
          if (issue.path[0] === "notes") errors.notes = "Notes can be at most 500 characters";
        }
      }
      return errors;
    }
    if (!selected) errors.allocation = "Choose the resident being billed";
    const parsed = createInvoiceSchema.safeParse({
      allocation_id: allocationId || "00000000-0000-0000-0000-000000000000",
      billing_period_start: periodStart,
      billing_period_end: periodEnd,
      due_date: dueDate,
      notes,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "billing_period_start") errors.periodStart = "Choose a start date";
        if (key === "billing_period_end") errors.periodEnd = "Choose an end date";
        if (key === "due_date") errors.dueDate = "Choose a due date";
        if (key === "notes") errors.notes = "Notes can be at most 500 characters";
      }
    }
    if (!errors.periodStart && !errors.periodEnd && periodEnd < periodStart) {
      errors.periodEnd = "The period can't end before it starts";
    }
    return errors;
  }, [isEdit, invoice?.id, selected, allocationId, periodStart, periodEnd, dueDate, notes]);

  const save = useMutation({
    mutationFn: async () => {
      if (isEdit && invoice) {
        await editFn({ data: { invoice_id: invoice.id, due_date: dueDate, notes: notes.trim() } });
        return invoice.invoice_number;
      }
      const out = await createFn({
        data: {
          allocation_id: allocationId,
          billing_period_start: periodStart,
          billing_period_end: periodEnd,
          due_date: dueDate,
          notes: notes.trim(),
        },
      });
      return out.invoice_number;
    },
    onSuccess: (number) => {
      toast.success(isEdit ? `Invoice ${number} updated` : `Invoice ${number} created`);
      onSaved();
      onOpenChange(false);
    },
    onError: (e) =>
      toast.error(
        getErrorMessage(e, isEdit ? "Couldn't update the invoice" : "Couldn't create the invoice"),
      ),
  });

  const shown: FieldErrors = isSubmitted ? validation : {};
  const isBusy = save.isPending;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitted(true);
    if (Object.keys(validation).length > 0) return;
    save.mutate();
  }

  function pick(a: EligibleAllocation) {
    setAllocationId(a.id);
    setPickerOpen(false);
    // Default due date: today + the plan's grace period.
    const d = new Date();
    d.setDate(d.getDate() + (a.fee_plan.grace_period_days ?? 0));
    setDueDate(isoDay(d));
  }

  const residentLabel = isEdit
    ? `${invoice?.students?.full_name ?? "Unknown resident"} · ${roomBedText(
        invoice?.allocations?.rooms ?? null,
        invoice?.allocations?.beds ?? null,
      )} · ${invoice?.fee_plans?.name ?? "One-off charge"}`
    : selected
      ? `${selected.students?.full_name ?? "—"} · ${roomBedText(selected.rooms, selected.beds)} · ${selected.fee_plan.name}`
      : null;

  return (
    <Dialog open={open} onOpenChange={(o) => (!o && isBusy ? undefined : onOpenChange(o))}>
      <DialogContent className="flex max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:max-w-xl sm:rounded-2xl">
        <DialogHeader className="border-b border-border px-6 pb-4 pt-6">
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? (
              <FilePen aria-hidden="true" className="h-5 w-5 text-primary" />
            ) : (
              <FilePlus2 aria-hidden="true" className="h-5 w-5 text-primary" />
            )}
            {isEdit ? `Edit invoice ${invoice?.invoice_number ?? ""}` : "Create invoice"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Due date and notes can be corrected. Status changes by recording a payment or voiding."
              : "Bill a resident for a period from their fee plan."}
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <FormRow
              id="invoice-resident"
              label="Resident (bed & fee plan)"
              isRequired
              isLocked={isEdit}
              error={shown.allocation}
            >
              {isEdit ? (
                <LockedValue id="invoice-resident" value={residentLabel ?? "—"} />
              ) : allocationsQ.isLoading ? (
                <Skeleton className="h-10 w-full rounded-xl" />
              ) : (
                <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      id="invoice-resident"
                      type="button"
                      variant="outline"
                      role="combobox"
                      aria-expanded={pickerOpen}
                      aria-invalid={!!shown.allocation}
                      disabled={isBusy}
                      className="h-10 w-full justify-between rounded-xl font-normal"
                    >
                      <span className={cn("truncate", !residentLabel && "text-muted-foreground")}>
                        {residentLabel ?? "Choose a resident with an active stay"}
                      </span>
                      <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search name, admission ID, room…" />
                      <CommandList>
                        <CommandEmpty>
                          {allocationsQ.isError
                            ? "Couldn't load residents."
                            : "No active residents with a fee plan."}
                        </CommandEmpty>
                        <CommandGroup>
                          {allocations.map((a) => (
                            <CommandItem
                              key={a.id}
                              value={`${a.students?.full_name ?? ""} ${a.students?.admission_number ?? ""} ${a.rooms?.room_number ?? ""} ${a.beds?.code ?? ""} ${a.id}`}
                              onSelect={() => pick(a)}
                            >
                              <Check
                                className={cn(
                                  "h-4 w-4",
                                  allocationId === a.id ? "opacity-100" : "opacity-0",
                                )}
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="truncate font-medium">
                                  {a.students?.full_name}{" "}
                                  <span className="font-normal text-muted-foreground">
                                    ({a.students?.admission_number})
                                  </span>
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {roomBedText(a.rooms, a.beds)} · {a.fee_plan.name}
                                </p>
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              )}
            </FormRow>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormRow
                id="invoice-period-start"
                label="Billing period start"
                isRequired
                isLocked={isEdit}
                error={shown.periodStart}
              >
                {isEdit ? (
                  <LockedValue
                    id="invoice-period-start"
                    value={
                      invoice?.billing_period_start ? fullDate(invoice.billing_period_start) : "—"
                    }
                  />
                ) : (
                  <Input
                    id="invoice-period-start"
                    type="date"
                    className={DATE_INPUT_CLASS}
                    disabled={isBusy}
                    aria-invalid={!!shown.periodStart}
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                  />
                )}
              </FormRow>
              <FormRow
                id="invoice-period-end"
                label="Billing period end"
                isRequired
                isLocked={isEdit}
                error={shown.periodEnd}
              >
                {isEdit ? (
                  <LockedValue
                    id="invoice-period-end"
                    value={invoice?.billing_period_end ? fullDate(invoice.billing_period_end) : "—"}
                  />
                ) : (
                  <Input
                    id="invoice-period-end"
                    type="date"
                    className={DATE_INPUT_CLASS}
                    disabled={isBusy}
                    aria-invalid={!!shown.periodEnd}
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                  />
                )}
              </FormRow>
            </div>

            <FormRow
              id="invoice-amount"
              label="Amount"
              isLocked
              hint={
                isEdit
                  ? "Amounts on an issued invoice never change — void it and create a corrected one instead."
                  : "Worked out from the fee plan's rent, mess, maintenance and other components, plus tax. Deposits are billed separately."
              }
            >
              <LockedValue
                id="invoice-amount"
                isEmphasised
                value={
                  isEdit
                    ? formatInr(invoice?.total_paise ?? 0)
                    : !selected
                      ? "Choose a resident first"
                      : amountQ.isLoading
                        ? "Calculating…"
                        : amountQ.isError
                          ? "Couldn't work out the amount"
                          : formatInr(amountQ.data?.total ?? 0)
                }
              />
            </FormRow>

            <FormRow
              id="invoice-status"
              label="Status"
              isLocked
              hint={
                !isEdit
                  ? "Every new invoice starts as Payment pending. It changes when payments are recorded."
                  : invoice && isInvoicePayable(invoice)
                    ? `${formatInr(invoice.balance_paise)} is still due. Record the full balance to mark it Paid, or a smaller amount to make it Partially paid. Void it to cancel.`
                    : "Status follows payments and refunds, so it can't be set by hand."
              }
            >
              <div
                id="invoice-status"
                className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-muted/40 px-3 py-1.5"
              >
                <InvoiceStatusPill status={isEdit ? (invoice?.status ?? "ISSUED") : "ISSUED"} />
                {isEdit && invoice && (onRecordPayment || onVoid) && isInvoiceEditable(invoice) ? (
                  <span className="flex flex-wrap gap-1.5">
                    {onRecordPayment && isInvoicePayable(invoice) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 rounded-lg"
                        disabled={isBusy}
                        onClick={onRecordPayment}
                      >
                        <ReceiptIndianRupee className="h-3.5 w-3.5" aria-hidden="true" /> Record
                        payment
                      </Button>
                    ) : null}
                    {onVoid ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 rounded-lg border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={isBusy}
                        onClick={onVoid}
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Void
                      </Button>
                    ) : null}
                  </span>
                ) : null}
              </div>
            </FormRow>

            <FormRow id="invoice-due" label="Due date" isRequired error={shown.dueDate}>
              <Input
                id="invoice-due"
                type="date"
                className={DATE_INPUT_CLASS}
                disabled={isBusy}
                aria-invalid={!!shown.dueDate}
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </FormRow>

            <FormRow id="invoice-notes" label="Notes (optional)" error={shown.notes}>
              <Textarea
                id="invoice-notes"
                rows={3}
                maxLength={500}
                disabled={isBusy}
                placeholder="Shown on the invoice, e.g. December rent"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </FormRow>

            {!isEdit ? (
              <p className="flex items-start gap-2 rounded-xl border border-info/30 bg-info/10 px-3 py-2 text-xs text-foreground">
                <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" />A
                resident can only be billed once for the same period — a duplicate is rejected.
              </p>
            ) : null}
          </div>

          <DialogFooter className="gap-2 border-t border-border bg-card px-6 py-4">
            <Button
              type="button"
              variant="ghost"
              disabled={isBusy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isBusy}>
              {isBusy ? (
                <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <Check aria-hidden="true" className="h-4 w-4" />
              )}
              {isBusy ? "Saving…" : isEdit ? "Save changes" : "Create invoice"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FormRow({
  id,
  label,
  isRequired = false,
  isLocked = false,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  isRequired?: boolean;
  isLocked?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="flex items-center gap-1.5">
        {label}
        {isRequired ? (
          <span aria-hidden="true" className="-ml-1 text-destructive">
            *
          </span>
        ) : null}
        {isLocked ? <Lock className="h-3 w-3 text-muted-foreground" aria-label="Locked" /> : null}
      </Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
    </div>
  );
}

function LockedValue({
  id,
  value,
  isEmphasised = false,
}: {
  id: string;
  value: string;
  isEmphasised?: boolean;
}) {
  return (
    <div
      id={id}
      aria-readonly="true"
      className={cn(
        "flex h-10 items-center truncate rounded-xl border border-dashed border-border bg-muted/40 px-3 text-sm text-muted-foreground",
        isEmphasised && "font-semibold tabular-nums text-foreground",
      )}
    >
      <span className="truncate">{value}</span>
    </div>
  );
}

/**
 * Void (cancel) an issued invoice. Invoices are financial records and are
 * never deleted: voiding keeps the row, records the reason and who did it.
 */
export function VoidInvoiceDialog({
  invoice,
  onOpenChange,
  onVoided,
}: {
  invoice: InvoiceRow | null;
  onOpenChange: (open: boolean) => void;
  onVoided: () => void;
}) {
  const voidFn = useServerFn(voidInvoice);
  const [reason, setReason] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);

  useEffect(() => {
    setReason("");
    setIsSubmitted(false);
  }, [invoice?.id]);

  const doVoid = useMutation({
    mutationFn: async () => {
      if (!invoice) throw new Error("No invoice selected");
      return voidFn({ data: { invoice_id: invoice.id, reason: reason.trim() } });
    },
    onSuccess: () => {
      toast.success(`Invoice ${invoice?.invoice_number ?? ""} voided`);
      onVoided();
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Couldn't void the invoice")),
  });

  const reasonError = reason.trim().length < 3 ? "Give a reason (at least 3 characters)" : null;

  return (
    <AlertDialog
      open={!!invoice}
      onOpenChange={(o) => (!o && doVoid.isPending ? undefined : onOpenChange(o))}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <Ban className="h-5 w-5 text-destructive" aria-hidden="true" />
            Void invoice {invoice?.invoice_number}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {invoice
              ? `${invoice.students?.full_name ?? "This resident"} will no longer owe ${formatInr(invoice.balance_paise)} on it. The invoice stays on record as Cancelled with your reason — it is never deleted. To bill a corrected amount, create a new invoice.`
              : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="void-reason">
            Reason <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="void-reason"
            rows={3}
            maxLength={500}
            value={reason}
            disabled={doVoid.isPending}
            aria-invalid={isSubmitted && !!reasonError}
            placeholder="e.g. Billed for the wrong period"
            onChange={(e) => setReason(e.target.value)}
          />
          {isSubmitted && reasonError ? (
            <p className="text-xs font-medium text-destructive">{reasonError}</p>
          ) : null}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={doVoid.isPending}>Keep invoice</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={doVoid.isPending}
            onClick={() => {
              setIsSubmitted(true);
              if (!reasonError) doVoid.mutate();
            }}
          >
            {doVoid.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : null}
            Void invoice
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
