import { CalendarDays, ChevronRight } from "lucide-react";

import { IconTile, softCardClasses, toneSurfaceClasses } from "@/components/student/ui";
import { formatInr } from "@/lib/finance";
import { cn } from "@/lib/utils";
import { formatFeeDate, type StudentInvoiceRow } from "./fee-status";

/**
 * "Next Due" strip under the invoice list: the earliest still-owed invoice whose due
 * date is today or later. The whole card jumps to that invoice in the list.
 */
export function NextDueCard({
  invoice,
  onShow,
}: {
  invoice: StudentInvoiceRow;
  onShow: (invoiceId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onShow(invoice.id)}
      className={cn(
        softCardClasses,
        toneSurfaceClasses.primary,
        "flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
      aria-label={`Next due: ${formatInr(invoice.balance_paise)} on ${formatFeeDate(invoice.due_date)}, invoice ${invoice.invoice_number}. Show invoice`}
    >
      <IconTile icon={CalendarDays} tone="primary" shape="circle" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted-foreground">Next Due</span>
        <span className="mt-0.5 block truncate text-base text-foreground">
          <span className="font-display font-bold tabular-nums">
            {formatInr(invoice.balance_paise)}
          </span>{" "}
          on {formatFeeDate(invoice.due_date)}
        </span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
    </button>
  );
}
