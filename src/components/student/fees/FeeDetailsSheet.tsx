import { useQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCw } from "lucide-react";

import { TonePill, softCardClasses, toneTextClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatInr } from "@/lib/finance";
import { billingPeriodLabel, invoiceRoomBed } from "@/lib/invoice-display";
import { cn } from "@/lib/utils";
import {
  formatFeeDate,
  invoiceStatusPresentation,
  isOutstanding,
  type StudentInvoiceRow,
} from "./fee-status";

/**
 * One invoice's stored amounts (RLS: invoices_student_read). Fee-plan components are
 * staff-only under RLS, so the breakdown is the invoice's own stored subtotal /
 * discount / tax / late fee — nothing is recalculated or itemised from the plan.
 */
function useInvoiceDetail(invoiceId: string | null) {
  return useQuery({
    queryKey: ["student-invoice-detail", invoiceId],
    enabled: !!invoiceId,
    queryFn: async () => {
      if (!invoiceId) return null;
      const { data, error } = await supabase
        .from("invoices")
        .select(
          "id, invoice_number, issue_date, due_date, billing_period_start, billing_period_end, status, subtotal_paise, discount_paise, tax_paise, late_fee_paise, total_paise, paid_paise, refunded_paise, deposit_adjusted_paise, balance_paise, notes, allocations(rooms(room_number), beds(code))",
        )
        .eq("id", invoiceId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
}

export function FeeDetailsSheet({
  invoices,
  invoiceId,
  onInvoiceChange,
  today,
  open,
  onOpenChange,
}: {
  invoices: StudentInvoiceRow[];
  invoiceId: string | null;
  onInvoiceChange: (invoiceId: string) => void;
  today: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const isMobile = useIsMobile();
  const q = useInvoiceDetail(open ? invoiceId : null);
  const inv = q.data;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "flex flex-col gap-4 overflow-y-auto",
          isMobile ? "max-h-[85vh] rounded-t-3xl" : "w-full sm:max-w-md",
        )}
      >
        <SheetHeader className="text-left">
          <SheetTitle>Fee Details</SheetTitle>
          <SheetDescription>What each invoice is for and how its amount adds up.</SheetDescription>
        </SheetHeader>

        {invoices.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            No invoices yet.
          </p>
        ) : (
          <>
            <Select value={invoiceId ?? undefined} onValueChange={onInvoiceChange}>
              <SelectTrigger aria-label="Choose an invoice">
                <SelectValue placeholder="Choose an invoice" />
              </SelectTrigger>
              <SelectContent>
                {invoices.map((i) => (
                  <SelectItem key={i.id} value={i.id}>
                    {i.invoice_number} · due {formatFeeDate(i.due_date)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {q.isLoading ? (
              <div className={cn(softCardClasses, "space-y-3 p-4")} aria-busy="true">
                <Skeleton className="h-5 w-40" />
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex justify-between gap-4">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-4 w-20" />
                  </div>
                ))}
              </div>
            ) : q.isError ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-destructive/20 bg-destructive/5 px-4 py-8 text-center">
                <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
                <p className="text-sm font-medium text-foreground">
                  We couldn't load this invoice.
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
                  <RotateCw aria-hidden="true" />
                  Try again
                </Button>
              </div>
            ) : !inv ? (
              <p className="text-center text-sm text-muted-foreground">
                This invoice is no longer available.
              </p>
            ) : (
              <InvoiceBreakdown inv={inv} today={today} />
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

type InvoiceDetail = NonNullable<ReturnType<typeof useInvoiceDetail>["data"]>;

function InvoiceBreakdown({ inv, today }: { inv: InvoiceDetail; today: string }) {
  const status = invoiceStatusPresentation(inv, today);
  const roomBed = invoiceRoomBed(inv);
  const isVoid = inv.status === "VOID";
  const balanceTone = isVoid ? "muted" : isOutstanding(inv) ? status.tone : "success";

  const facts: Array<[string, string]> = [
    ["Billing period", billingPeriodLabel(inv.billing_period_start, inv.billing_period_end)],
    ["Issued on", formatFeeDate(inv.issue_date)],
    ["Due by", formatFeeDate(inv.due_date)],
  ];
  if (roomBed) facts.push(["Room", roomBed]);

  const amounts: Array<[string, string]> = [["Subtotal", formatInr(inv.subtotal_paise)]];
  if (inv.discount_paise > 0) amounts.push(["Discount", `− ${formatInr(inv.discount_paise)}`]);
  if (inv.tax_paise > 0) amounts.push(["Tax", formatInr(inv.tax_paise)]);
  if (inv.late_fee_paise > 0) amounts.push(["Late fee", formatInr(inv.late_fee_paise)]);

  return (
    <div className="space-y-4">
      <div className={cn(softCardClasses, "p-4")}>
        <div className="flex items-start justify-between gap-2">
          <p className="font-display text-base font-semibold text-foreground">
            {inv.invoice_number}
          </p>
          <TonePill tone={status.tone} icon={status.icon}>
            {status.label}
          </TonePill>
        </div>
        <dl className="mt-3 space-y-2 text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className={cn(softCardClasses, "p-4")}>
        <h3 className="text-sm font-semibold text-foreground">Amount</h3>
        <dl className="mt-3 space-y-2 text-sm">
          {amounts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="tabular-nums text-foreground">{v}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-border pt-2 font-semibold">
            <dt className="text-foreground">Total</dt>
            <dd className="tabular-nums text-foreground">{formatInr(inv.total_paise)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Paid</dt>
            <dd className="tabular-nums text-foreground">{formatInr(inv.paid_paise)}</dd>
          </div>
          {inv.deposit_adjusted_paise > 0 ? (
            // Settled from the security deposit at move-out (complete_move_out); the
            // stored balance already subtracts it, so show it to make the rows add up.
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Adjusted from deposit</dt>
              <dd className="tabular-nums text-foreground">
                {formatInr(inv.deposit_adjusted_paise)}
              </dd>
            </div>
          ) : null}
          {inv.refunded_paise > 0 ? (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Refunded</dt>
              <dd className="tabular-nums text-foreground">{formatInr(inv.refunded_paise)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-4 rounded-lg bg-muted/60 px-2 py-1.5 font-semibold">
            <dt className="text-foreground">Balance due</dt>
            <dd className={cn("tabular-nums", toneTextClasses[balanceTone])}>
              {isVoid ? "Not payable" : formatInr(inv.balance_paise)}
            </dd>
          </div>
        </dl>
      </div>

      {inv.notes?.trim() ? (
        <div className={cn(softCardClasses, "p-4")}>
          <h3 className="text-sm font-semibold text-foreground">Notes</h3>
          <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
            {inv.notes.trim()}
          </p>
        </div>
      ) : null}
    </div>
  );
}
