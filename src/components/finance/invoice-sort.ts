import type { InvoiceSortKey } from "@/components/finance/InvoiceTable";
import type { SortDir } from "@/components/finance/SortableHead";

/** Phone sort choices for the invoice card list (inline menu, or the filter sheet). */
export const INVOICE_SORT_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
  key: InvoiceSortKey;
  dir: SortDir;
}> = [
  { value: "issue_date:desc", label: "Newest first", key: "issue_date", dir: "desc" },
  { value: "issue_date:asc", label: "Oldest first", key: "issue_date", dir: "asc" },
  { value: "due_date:asc", label: "Due soonest", key: "due_date", dir: "asc" },
  { value: "balance_paise:desc", label: "Highest balance", key: "balance_paise", dir: "desc" },
  { value: "total_paise:desc", label: "Highest amount", key: "total_paise", dir: "desc" },
  { value: "invoice_number:asc", label: "Invoice number", key: "invoice_number", dir: "asc" },
];
