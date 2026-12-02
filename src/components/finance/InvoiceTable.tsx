import type { ReactNode } from "react";
import {
  Ban,
  Eye,
  FileDown,
  Loader2,
  MoreHorizontal,
  Pencil,
  ReceiptIndianRupee,
} from "lucide-react";

import { InvoiceStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { SortableHead, type SortDir } from "@/components/finance/SortableHead";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatInr } from "@/lib/finance";
import {
  billingPeriodLabel,
  invoiceRoomBed,
  isInvoiceEditable,
  isInvoicePayable,
} from "@/lib/invoice-display";
import { fullDate } from "@/lib/property-finance";
import { cn } from "@/lib/utils";

interface InvoiceRow {
  id: string;
  invoice_number: string;
  student_id: string;
  allocation_id?: string | null;
  fee_plan_id?: string | null;
  billing_period_start?: string | null;
  billing_period_end?: string | null;
  issue_date: string;
  due_date: string;
  status: string;
  subtotal_paise?: number;
  tax_paise?: number;
  total_paise: number;
  paid_paise: number;
  balance_paise: number;
  notes?: string | null;
  void_reason?: string | null;
  students?: { full_name: string } | null;
  fee_plans?: { name: string } | null;
  allocations?: {
    rooms: { room_number: string } | null;
    beds: { code: string } | null;
  } | null;
}
export type { InvoiceRow };

/** Columns the invoice list can be sorted by (listPropertyInvoices' sort_by whitelist). */
export type InvoiceSortKey =
  "issue_date" | "due_date" | "total_paise" | "paid_paise" | "balance_paise" | "invoice_number";

/**
 * Invoice list. Its columns are exactly what the Create / Edit invoice form
 * captures (resident + bed, billing period + fee plan, amount, due date,
 * notes) plus what the system derives (number, issue date, status, paid,
 * balance). Rows open the read-only details; Edit / Void appear only when the
 * caller may use them and the invoice can still change.
 */
export function InvoiceTable({
  rows,
  isFetching = false,
  sortKey,
  sortDir,
  onSort,
  onView,
  onDownload,
  downloadingId,
  onRecordPayment,
  onEdit,
  onVoid,
}: {
  rows: InvoiceRow[];
  isFetching?: boolean;
  sortKey: InvoiceSortKey;
  sortDir: SortDir;
  onSort: (key: InvoiceSortKey, dir: SortDir) => void;
  onView: (row: InvoiceRow) => void;
  onDownload: (row: InvoiceRow) => void;
  downloadingId: string | null;
  /** Shown on invoices that still have a payable balance. */
  onRecordPayment?: (row: InvoiceRow) => void;
  onEdit?: (row: InvoiceRow) => void;
  onVoid?: (row: InvoiceRow) => void;
}) {
  const sortProps = { activeKey: sortKey, dir: sortDir, onSort };
  return (
    <div className={cn("overflow-x-auto", isFetching && "opacity-70")}>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <SortableHead label="Invoice" sortKey="invoice_number" {...sortProps} />
            <TableHead>Resident</TableHead>
            <TableHead>Billing period</TableHead>
            <SortableHead label="Issued" sortKey="issue_date" {...sortProps} />
            <SortableHead label="Due" sortKey="due_date" {...sortProps} />
            <TableHead>Status</TableHead>
            <SortableHead label="Amount" sortKey="total_paise" align="right" {...sortProps} />
            <SortableHead label="Paid" sortKey="paid_paise" align="right" {...sortProps} />
            <SortableHead label="Balance" sortKey="balance_paise" align="right" {...sortProps} />
            <TableHead className="w-[1%] text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const editable = isInvoiceEditable(r);
            const roomBed = invoiceRoomBed(r);
            return (
              <TableRow key={r.id} className="cursor-pointer" onClick={() => onView(r)}>
                <TableCell className="max-w-[190px]">
                  <span className="block whitespace-nowrap font-mono text-xs font-medium text-foreground">
                    {r.invoice_number}
                  </span>
                  {r.notes ? (
                    <span className="block truncate text-xs text-muted-foreground" title={r.notes}>
                      {r.notes}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <ResidentAvatar
                    id={r.student_id}
                    name={r.students?.full_name ?? "Unknown resident"}
                  />
                  {roomBed ? (
                    <span className="mt-0.5 block pl-[42px] text-xs text-muted-foreground">
                      {roomBed}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <span className="block whitespace-nowrap text-foreground">
                    {billingPeriodLabel(r.billing_period_start, r.billing_period_end)}
                  </span>
                  <span className="block max-w-[180px] truncate text-xs text-muted-foreground">
                    {r.fee_plans?.name ?? "One-off charge"}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {fullDate(r.issue_date)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-foreground">
                  {fullDate(r.due_date)}
                </TableCell>
                <TableCell>
                  <InvoiceStatusPill status={r.status} />
                </TableCell>
                <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
                  {formatInr(r.total_paise)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums text-muted-foreground">
                  {formatInr(r.paid_paise)}
                </TableCell>
                <TableCell
                  className={cn(
                    "whitespace-nowrap text-right font-semibold tabular-nums",
                    r.balance_paise > 0 && r.status !== "VOID"
                      ? "text-destructive"
                      : "text-foreground",
                  )}
                >
                  {formatInr(r.balance_paise)}
                </TableCell>
                <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1.5">
                    {onRecordPayment && isInvoicePayable(r) ? (
                      <RowAction
                        label={`Record a payment for ${r.invoice_number}`}
                        onClick={() => onRecordPayment(r)}
                      >
                        <ReceiptIndianRupee className="h-4 w-4" />
                      </RowAction>
                    ) : null}
                    <RowAction
                      label={`Download ${r.invoice_number} as PDF`}
                      disabled={downloadingId === r.id}
                      onClick={() => onDownload(r)}
                    >
                      {downloadingId === r.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <FileDown className="h-4 w-4" />
                      )}
                    </RowAction>
                    <RowAction label={`View ${r.invoice_number}`} onClick={() => onView(r)}>
                      <Eye className="h-4 w-4" />
                    </RowAction>
                    {(onEdit || onVoid) && editable ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8 rounded-lg"
                            aria-label={`More actions for ${r.invoice_number}`}
                            title="More actions"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          {onEdit ? (
                            <DropdownMenuItem onSelect={() => onEdit(r)}>
                              <Pencil className="h-4 w-4" /> Edit invoice
                            </DropdownMenuItem>
                          ) : null}
                          {onVoid ? (
                            <DropdownMenuItem
                              className="text-destructive focus:text-destructive"
                              onSelect={() => onVoid(r)}
                            >
                              <Ban className="h-4 w-4" /> Void invoice
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function RowAction({
  label,
  disabled,
  isDestructive,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  isDestructive?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      disabled={disabled}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "h-8 w-8 rounded-lg",
        isDestructive &&
          "border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
    >
      {children}
    </Button>
  );
}
