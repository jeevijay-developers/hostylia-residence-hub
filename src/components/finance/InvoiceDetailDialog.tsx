import { useQuery } from "@tanstack/react-query";
import {
  Download,
  FileDown,
  FlaskConical,
  Loader2,
  ReceiptIndianRupee,
  ReceiptText,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds, nameEmbed } from "@/lib/student-finance-directory";
import { formatInr, sumReceivedPaise } from "@/lib/finance";
import { fullDate, humanize } from "@/lib/property-finance";
import { InvoiceStatusPill, PaymentStatusPill } from "@/components/finance/FinanceStatusPills";
import { billingPeriodLabel } from "@/lib/invoice-display";
import { useInvoicePdfDownload, useReceiptDownload } from "@/lib/finance-downloads";
import { isInvoicePayable } from "@/lib/invoice-display";

/**
 * Read-only invoice detail — shared by Accountant (and reusable by Admin
 * later without duplication). Fetches the full invoice row (GST fields
 * included) plus its payment history via the existing RLS-scoped client.
 */
export function InvoiceDetailDialog({
  invoiceId,
  onOpenChange,
  onRecordPayment,
}: {
  invoiceId: string;
  onOpenChange: (open: boolean) => void;
  /** Offered while the invoice still has a payable balance (caller may record payments). */
  onRecordPayment?: () => void;
}) {
  const invoiceQ = useQuery({
    queryKey: ["invoice-detail", invoiceId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select(
          "id, invoice_number, issue_date, due_date, billing_period_start, billing_period_end, status, subtotal_paise, discount_paise, tax_paise, late_fee_paise, total_paise, paid_paise, refunded_paise, balance_paise, gst_invoice, seller_gstin_snapshot, buyer_gstin_snapshot, notes, void_reason, student_id, students(full_name), fee_plans(name)",
        )
        .eq("id", invoiceId)
        .single();
      if (error) throw new Error(error.message);
      // A finance-only Accountant reads no students rows (S3 / B25): the name comes from the labels RPC.
      const [filled] = await fillStudentEmbeds(supabase, [data], (r) => r.students, nameEmbed);
      return filled;
    },
  });

  const paymentsQ = useQuery({
    queryKey: ["invoice-payments", invoiceId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("id, payment_number, mode, amount_paise, status, provider, paid_at")
        .eq("invoice_id", invoiceId)
        .order("paid_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });

  const inv = invoiceQ.data;
  const { downloadingId, download } = useReceiptDownload();
  const invoicePdf = useInvoicePdfDownload();

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <ReceiptText className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="font-mono text-base">
                {inv?.invoice_number ?? "Invoice"}
              </DialogTitle>
              <DialogDescription>Invoice details and payments received</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {invoiceQ.isLoading && <Skeleton className="h-40 w-full rounded-xl" />}

        {inv && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate font-medium text-foreground">
                {inv.students?.full_name ?? "—"}
              </span>
              <InvoiceStatusPill status={inv.status} />
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl border border-border/80 bg-muted/20 p-3">
              <Row
                label="Billing period"
                value={billingPeriodLabel(inv.billing_period_start, inv.billing_period_end)}
              />
              <Row label="Fee plan" value={inv.fee_plans?.name ?? "One-off charge"} />
              <Row label="Issue date" value={fullDate(inv.issue_date)} />
              <Row label="Due date" value={fullDate(inv.due_date)} />
              <Row label="Subtotal" value={formatInr(inv.subtotal_paise)} />
              <Row label="Discount" value={formatInr(inv.discount_paise)} />
              <Row label="Tax" value={formatInr(inv.tax_paise)} />
              <Row label="Late fee" value={formatInr(inv.late_fee_paise)} />
              <Row label="Total" value={formatInr(inv.total_paise)} strong />
              <Row label="Paid" value={formatInr(inv.paid_paise)} />
              <Row label="Refunded" value={formatInr(inv.refunded_paise)} />
              <Row label="Remaining Balance" value={formatInr(inv.balance_paise)} strong />
            </div>

            {inv.gst_invoice && (
              <div className="rounded-xl border border-border/80 bg-muted/20 p-3 text-xs">
                <p className="mb-1 font-medium text-foreground">GST invoice</p>
                <p className="text-muted-foreground">
                  Seller GSTIN: {inv.seller_gstin_snapshot ?? "—"}
                </p>
                <p className="text-muted-foreground">
                  Buyer GSTIN: {inv.buyer_gstin_snapshot ?? "—"}
                </p>
              </div>
            )}

            {inv.notes && <p className="text-xs text-muted-foreground">Notes: {inv.notes}</p>}
            {inv.status === "VOID" && inv.void_reason && (
              <p className="rounded-xl border border-border/80 bg-muted/30 p-2.5 text-xs text-muted-foreground">
                Voided: {inv.void_reason}
              </p>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted-foreground">Payment history</p>
              {paymentsQ.isLoading && <Skeleton className="h-12 w-full rounded-xl" />}
              {!paymentsQ.isLoading && (paymentsQ.data ?? []).length === 0 && (
                <p className="text-xs text-muted-foreground">No payments recorded yet.</p>
              )}
              {!paymentsQ.isLoading &&
                (paymentsQ.data ?? []).map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/10 p-2.5 text-xs"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      {p.payment_number} · {humanize(p.mode)}
                      {p.paid_at && ` · ${fullDate(p.paid_at)}`}
                      {p.provider === "simulated" && (
                        <Badge variant="warning" className="gap-1 text-[10px]">
                          <FlaskConical className="h-3 w-3" /> SIMULATED
                        </Badge>
                      )}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-2">
                      <PaymentStatusPill status={p.status} />
                      <span className="font-semibold text-foreground">
                        {formatInr(p.amount_paise)}
                      </span>
                      {["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status) && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-10 w-10 sm:h-6 sm:w-6"
                          title="Download receipt (PDF)"
                          aria-label={`Download receipt ${p.payment_number}`}
                          disabled={downloadingId === p.id}
                          onClick={() => void download(p.id)}
                        >
                          {downloadingId === p.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                    </span>
                  </div>
                ))}
              {!paymentsQ.isLoading && (paymentsQ.data ?? []).length > 0 && (
                <div className="flex items-center justify-between px-1 text-xs">
                  <span className="text-muted-foreground">Total received (successful only)</span>
                  <span className="font-semibold text-foreground">
                    {formatInr(sumReceivedPaise(paymentsQ.data ?? []))}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-border/80 pt-4 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                className="h-11 rounded-xl sm:h-10"
                disabled={invoicePdf.downloadingId === inv.id}
                onClick={() => void invoicePdf.download(inv.id)}
              >
                {invoicePdf.downloadingId === inv.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FileDown className="h-4 w-4" aria-hidden="true" />
                )}
                Download invoice (PDF)
              </Button>
              {onRecordPayment && isInvoicePayable(inv) ? (
                <Button className="h-11 rounded-xl sm:h-10" onClick={onRecordPayment}>
                  <ReceiptIndianRupee className="h-4 w-4" aria-hidden="true" /> Record payment
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? "font-semibold text-foreground" : "text-foreground"}>{value}</p>
    </div>
  );
}
