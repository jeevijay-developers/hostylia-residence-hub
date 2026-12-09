import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Check, ChevronsUpDown, Loader2, ReceiptIndianRupee } from "lucide-react";

import {
  PaymentModeToggle,
  PaymentReferenceFields,
  RupeeInput,
  StudentField,
} from "@/components/hostel/students/StudentChargeFields";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds, nameAndAdmissionEmbed } from "@/lib/student-finance-directory";
import { formatInr } from "@/lib/finance";
import { readAllPages } from "@/lib/paged-read";
import { recordManualPayment } from "@/lib/finance.functions";
import { useIntentKey } from "@/lib/idempotency";
import { PAYABLE_INVOICE_STATUSES } from "@/lib/invoice-display";
import { fullDate } from "@/lib/property-finance";
import { cn, getErrorMessage } from "@/lib/utils";
import {
  rupeesTextField,
  rupeesTextToPaise,
  studentPaymentSchema,
  type OfflinePaymentMode,
} from "@/schemas/student";

interface OpenInvoice {
  id: string;
  invoice_number: string;
  status: string;
  balance_paise: number;
  total_paise: number;
  due_date: string;
  students: { full_name: string; admission_number: string } | null;
  fee_plans: { name: string } | null;
}

interface FormState {
  invoiceId: string;
  amountRupees: string;
  mode: OfflinePaymentMode;
  reference: string;
  chequeDate: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  invoiceId: "",
  amountRupees: "",
  mode: "CASH",
  reference: "",
  chequeDate: "",
  notes: "",
};

type FieldErrors = Partial<Record<keyof FormState, string>>;

const PATH_TO_FIELD: Record<string, keyof FormState> = {
  amount_paise: "amountRupees",
  mode: "mode",
  reference: "reference",
  cheque_date: "chequeDate",
};

function paiseToRupeesText(paise: number) {
  return (paise / 100).toFixed(2).replace(/\.00$/, "");
}

/**
 * Record an offline payment (cash, UPI, bank transfer, cheque, other) against
 * any unpaid invoice of the property. Same fields, same validation and same
 * server call (record_manual_payment) as the Students tab's Record payment —
 * just with an invoice picker across all residents. A receipt is generated
 * automatically.
 *
 * `canDownloadReceipt` = the caller can read payments (payments_view). A Warden with Cash collection
 * cannot (payments_view is never a Warden key), so the success toast offers no "Download receipt"
 * (it would always fail to load the payment) and says the receipt is sent automatically instead.
 */
export function RecordPropertyPaymentDialog({
  open,
  onOpenChange,
  propertyId,
  initialInvoiceId,
  canDownloadReceipt = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  propertyId: string;
  /** Opens with this invoice chosen and its balance filled in (e.g. from an invoice row). */
  initialInvoiceId?: string | null;
  /** Offer "Download receipt" after recording (needs payments_view to read the payment back). */
  canDownloadReceipt?: boolean;
}) {
  const qc = useQueryClient();
  const recordFn = useServerFn(recordManualPayment);
  const intent = useIntentKey();
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [isSeeded, setIsSeeded] = useState(false);
  const patch = (next: Partial<FormState>) => setForm((f) => ({ ...f, ...next }));

  useEffect(() => {
    if (!open) {
      intent.reset();
      setForm(EMPTY_FORM);
      setIsSubmitted(false);
      setPickerOpen(false);
      setIsSeeded(false);
    }
  }, [open, intent]);

  const invoicesQ = useQuery({
    queryKey: ["open-invoices", propertyId],
    enabled: open,
    queryFn: async (): Promise<OpenInvoice[]> => {
      // Every page: a single read stopped at PostgREST's 1000-row limit, so unpaid invoices past it
      // could not be picked (or preselected from an invoice row).
      const { data, error } = await readAllPages((from, to) =>
        supabase
          .from("invoices")
          .select(
            "id, invoice_number, status, balance_paise, total_paise, due_date, student_id, students(full_name, admission_number), fee_plans(name)",
          )
          .eq("property_id", propertyId)
          .in("status", PAYABLE_INVOICE_STATUSES)
          .gt("balance_paise", 0)
          .is("deleted_at", null)
          .order("due_date")
          .order("id")
          .range(from, to),
      );
      if (error) throw new Error("We couldn't load unpaid invoices. Please try again.");
      // A finance-only Accountant reads no students rows (S3 / B25): names from the labels RPC.
      return fillStudentEmbeds(supabase, data, (r) => r.students, nameAndAdmissionEmbed);
    },
  });
  const invoices = useMemo(() => invoicesQ.data ?? [], [invoicesQ.data]);
  const selected = invoices.find((i) => i.id === form.invoiceId) ?? null;

  // Opened for a specific invoice: choose it and fill in its full balance once the list is in.
  useEffect(() => {
    if (!open || isSeeded || !initialInvoiceId || !invoicesQ.data) return;
    const inv = invoicesQ.data.find((i) => i.id === initialInvoiceId);
    if (inv) {
      setForm((f) => ({
        ...f,
        invoiceId: inv.id,
        amountRupees: paiseToRupeesText(inv.balance_paise),
      }));
    }
    setIsSeeded(true);
  }, [open, isSeeded, initialInvoiceId, invoicesQ.data]);

  const validation = useMemo(() => {
    const errors: FieldErrors = {};
    if (!selected) errors.invoiceId = "Choose the invoice being paid";
    const amountText = rupeesTextField.safeParse(form.amountRupees);
    if (!amountText.success) {
      errors.amountRupees = amountText.error.issues[0]?.message ?? "Enter a valid amount";
    }
    const amountPaise = rupeesTextToPaise(form.amountRupees);
    const parsed = studentPaymentSchema.safeParse({
      amount_paise: amountPaise,
      mode: form.mode,
      reference: form.mode === "CASH" ? "" : form.reference,
      cheque_date: form.mode === "CHEQUE" ? form.chequeDate : "",
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = PATH_TO_FIELD[String(issue.path[0])];
        if (field && !errors[field]) errors[field] = issue.message;
      }
    }
    if (selected && amountPaise > selected.balance_paise && !errors.amountRupees) {
      errors.amountRupees = `Can't be more than the balance of ${formatInr(selected.balance_paise)}`;
    }
    if (form.notes.trim().length > 500) errors.notes = "Notes can be at most 500 characters";
    return { errors, payment: parsed.success ? parsed.data : null };
  }, [form, selected]);

  const mut = useMutation({
    mutationFn: async () => {
      const { payment } = validation;
      if (!selected || !payment) throw new Error("Check the highlighted fields");
      // The invoice may have been paid or voided since the list loaded; record_manual_payment
      // re-checks under a row lock, this just gives a clearer message first.
      const { data: fresh } = await supabase
        .from("invoices")
        .select("status, balance_paise")
        .eq("id", selected.id)
        .maybeSingle();
      if (!fresh || !PAYABLE_INVOICE_STATUSES.includes(fresh.status) || fresh.balance_paise <= 0) {
        qc.invalidateQueries({ queryKey: ["open-invoices", propertyId] });
        patch({ invoiceId: "" });
        throw new Error(
          "That invoice is no longer unpaid — choose it again from the refreshed list",
        );
      }
      const body = {
        invoice_id: selected.id,
        mode: payment.mode,
        amount_paise: payment.amount_paise,
        offline_reference: payment.reference ?? "",
        cheque_date: payment.cheque_date ?? "",
        notes: form.notes.trim(),
      };
      return recordFn({
        data: { ...body, idempotency_key: intent.keyFor(JSON.stringify(body)) },
      });
    },
    onSuccess: async (out) => {
      intent.reset();
      const paidInFull =
        !!selected && rupeesTextToPaise(form.amountRupees) >= selected.balance_paise;
      const summary = `${selected?.students?.full_name ?? "Resident"} — invoice ${
        paidInFull ? "is now Paid" : "is now Partially paid"
      }.`;
      toast.success(`Payment recorded: ${out.payment_number}`, {
        description: canDownloadReceipt
          ? summary
          : `${summary} A receipt is sent to the student and guardians automatically.`,
        action: canDownloadReceipt
          ? {
              label: "Download receipt",
              onClick: () => {
                // jsPDF loads on this click, not with the dialog.
                import("@/lib/finance-pdf")
                  .then((m) => m.downloadReceiptPdf(out.payment_id))
                  .catch((e: unknown) =>
                    toast.error(getErrorMessage(e, "Could not download the receipt")),
                  );
              },
            }
          : undefined,
        duration: 10_000,
      });
      await Promise.all(
        [
          ["open-invoices"],
          ["invoice-detail"],
          ["invoice-payments"],
          ["invoices"],
          ["payments"],
          ["property-finance", propertyId],
          ["students-tab"],
        ].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
      onOpenChange(false);
    },
    onError: (e) => toast.error(getErrorMessage(e, "Could not record the payment")),
  });

  const shown: FieldErrors = isSubmitted ? validation.errors : {};
  const isBusy = mut.isPending;

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitted(true);
    if (Object.keys(validation.errors).length > 0) return;
    mut.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (!o && isBusy ? undefined : onOpenChange(o))}>
      <DialogContent className="flex max-h-[100dvh] w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-h-[90vh] sm:w-[calc(100%-2rem)] sm:max-w-lg sm:rounded-2xl">
        <DialogHeader className="border-b border-border px-4 pb-4 pt-6 text-left sm:px-6">
          <DialogTitle className="flex items-center gap-2">
            <ReceiptIndianRupee aria-hidden="true" className="h-5 w-5 text-primary" />
            Record payment
          </DialogTitle>
          <DialogDescription>
            Offline payment against an unpaid invoice. A receipt is issued automatically.
          </DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6">
            <StudentField
              id="property-payment-invoice"
              label="Invoice"
              isRequired
              error={shown.invoiceId}
              hint={
                selected
                  ? `${selected.fee_plans?.name ?? "One-off charge"} · due ${fullDate(selected.due_date)}`
                  : undefined
              }
            >
              {(a11y) =>
                invoicesQ.isLoading ? (
                  <Skeleton className="h-10 w-full rounded-xl" />
                ) : (
                  <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        {...a11y}
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={pickerOpen}
                        disabled={isBusy}
                        className="h-10 w-full justify-between rounded-xl font-normal"
                      >
                        <span className={cn("truncate", !selected && "text-muted-foreground")}>
                          {selected
                            ? `${selected.invoice_number} · ${selected.students?.full_name ?? "—"} · ${formatInr(selected.balance_paise)}`
                            : "Choose an unpaid invoice"}
                        </span>
                        <ChevronsUpDown
                          className="h-4 w-4 shrink-0 opacity-50"
                          aria-hidden="true"
                        />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-(--radix-popover-trigger-width) max-w-[calc(100vw-2rem)] p-0"
                      align="start"
                    >
                      <Command>
                        <CommandInput placeholder="Search resident or invoice #…" />
                        <CommandList>
                          <CommandEmpty>
                            {invoicesQ.isError ? "Couldn't load invoices." : "No unpaid invoices."}
                          </CommandEmpty>
                          <CommandGroup>
                            {invoices.map((inv) => (
                              <CommandItem
                                key={inv.id}
                                value={`${inv.invoice_number} ${inv.students?.full_name ?? ""} ${inv.students?.admission_number ?? ""} ${inv.id}`}
                                onSelect={() => {
                                  patch({
                                    invoiceId: inv.id,
                                    amountRupees: paiseToRupeesText(inv.balance_paise),
                                  });
                                  setPickerOpen(false);
                                }}
                              >
                                <Check
                                  className={cn(
                                    "h-4 w-4",
                                    form.invoiceId === inv.id ? "opacity-100" : "opacity-0",
                                  )}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate font-medium">
                                    {inv.students?.full_name ?? "—"}{" "}
                                    <span className="font-mono text-xs font-normal text-muted-foreground">
                                      {inv.invoice_number}
                                    </span>
                                  </p>
                                  <p className="truncate text-xs text-muted-foreground">
                                    Due {fullDate(inv.due_date)}
                                    {inv.status === "OVERDUE" ? " · overdue" : ""}
                                  </p>
                                </div>
                                <span className="shrink-0 text-sm font-semibold tabular-nums">
                                  {formatInr(inv.balance_paise)}
                                </span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                )
              }
            </StudentField>

            <StudentField
              id="property-payment-amount"
              label="Amount received"
              isRequired
              error={shown.amountRupees}
              hint={
                selected
                  ? `Balance ${formatInr(selected.balance_paise)} of ${formatInr(selected.total_paise)}. Enter less for a part payment — the invoice becomes Partially paid and the rest stays due.`
                  : undefined
              }
            >
              {(a11y) => (
                <RupeeInput
                  {...a11y}
                  disabled={isBusy}
                  value={form.amountRupees}
                  onChange={(amountRupees) => patch({ amountRupees })}
                />
              )}
            </StudentField>

            <PaymentModeToggle
              id="property-payment-mode"
              disabled={isBusy}
              value={form.mode}
              onChange={(mode) => patch({ mode })}
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PaymentReferenceFields
                idPrefix="property-payment"
                mode={form.mode}
                reference={form.reference}
                chequeDate={form.chequeDate}
                onReferenceChange={(reference) => patch({ reference })}
                onChequeDateChange={(chequeDate) => patch({ chequeDate })}
                errors={{ reference: shown.reference, chequeDate: shown.chequeDate }}
                disabled={isBusy}
              />
            </div>

            <StudentField id="property-payment-notes" label="Notes (optional)" error={shown.notes}>
              {(a11y) => (
                <Textarea
                  {...a11y}
                  rows={2}
                  maxLength={500}
                  disabled={isBusy}
                  value={form.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                />
              )}
            </StudentField>
          </div>

          <DialogFooter className="gap-2 border-t border-border bg-card px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4">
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
                <ReceiptIndianRupee aria-hidden="true" className="h-4 w-4" />
              )}
              {isBusy ? "Recording…" : "Record payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
