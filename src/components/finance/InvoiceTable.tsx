import type { ReactNode } from "react";
import {
  ArrowUpDown,
  Ban,
  Eye,
  FileDown,
  Loader2,
  MoreHorizontal,
  Pencil,
  ReceiptIndianRupee,
} from "lucide-react";

import { InvoiceStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { INVOICE_SORT_OPTIONS } from "@/components/finance/invoice-sort";
import { SortableHead, type SortDir } from "@/components/finance/SortableHead";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  hideMobileSort = false,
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
  /** Phones: drop the card list's sort menu (the caller offers sort in its filter sheet). */
  hideMobileSort?: boolean;
}) {
  const sortProps = { activeKey: sortKey, dir: sortDir, onSort };
  return (
    <>
      {/* Phones: a card per invoice (a ten-column table would only scroll sideways). */}
      <InvoiceCardList
        rows={rows}
        isFetching={isFetching}
        sortKey={sortKey}
        sortDir={sortDir}
        onSort={onSort}
        onView={onView}
        onDownload={onDownload}
        downloadingId={downloadingId}
        onRecordPayment={onRecordPayment}
        onEdit={onEdit}
        onVoid={onVoid}
        hideMobileSort={hideMobileSort}
      />
      <div className={cn("hidden overflow-x-auto md:block", isFetching && "opacity-70")}>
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
                      <span
                        className="block truncate text-xs text-muted-foreground"
                        title={r.notes}
                      >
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
    </>
  );
}

type InvoiceListProps = Parameters<typeof InvoiceTable>[0];

/**
 * The invoice list as cards, below `md` only: number + status, resident and bed, billing period,
 * due date and amounts, with the same actions as the table row (44px-wide hit areas). Tapping the
 * card opens the read-only details, like a table row. A sort menu replaces the column headers.
 */
function InvoiceCardList({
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
  hideMobileSort = false,
}: InvoiceListProps) {
  const current = `${sortKey}:${sortDir}`;
  const hasCurrent = INVOICE_SORT_OPTIONS.some((o) => o.value === current);
  return (
    <div className={cn("space-y-3 md:hidden", isFetching && "opacity-70")}>
      {hideMobileSort ? null : (
        <Select
          value={hasCurrent ? current : undefined}
          onValueChange={(v) => {
            const o = INVOICE_SORT_OPTIONS.find((x) => x.value === v);
            if (o) onSort(o.key, o.dir);
          }}
        >
          <SelectTrigger className="h-10 rounded-xl" aria-label="Sort invoices">
            <span className="flex items-center gap-2">
              <ArrowUpDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <SelectValue placeholder="Sort" />
            </span>
          </SelectTrigger>
          <SelectContent>
            {INVOICE_SORT_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <ul className="space-y-3">
        {rows.map((r) => {
          const roomBed = invoiceRoomBed(r);
          const editable = isInvoiceEditable(r);
          const owes = r.balance_paise > 0 && r.status !== "VOID";
          return (
            <li
              key={r.id}
              className="relative space-y-3 rounded-2xl border border-border/80 bg-card p-4 has-[button[data-card-open]:focus-visible]:ring-2 has-[button[data-card-open]:focus-visible]:ring-ring"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  {/* Stretched button: the whole card opens the details, like a table row. */}
                  <button
                    type="button"
                    data-card-open
                    onClick={() => onView(r)}
                    className="block max-w-full truncate text-left font-mono text-sm font-semibold text-foreground after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:outline-none"
                    aria-label={`View ${r.invoice_number}`}
                  >
                    {r.invoice_number}
                  </button>
                  <p className="truncate text-xs text-muted-foreground">
                    {billingPeriodLabel(r.billing_period_start, r.billing_period_end)} ·{" "}
                    {r.fee_plans?.name ?? "One-off charge"}
                  </p>
                </div>
                <InvoiceStatusPill status={r.status} className="shrink-0" />
              </div>

              <div className="min-w-0">
                <ResidentAvatar
                  id={r.student_id}
                  name={r.students?.full_name ?? "Unknown resident"}
                />
                {roomBed ? (
                  <span className="mt-0.5 block pl-[42px] text-xs text-muted-foreground">
                    {roomBed}
                  </span>
                ) : null}
              </div>

              {/* Money is never truncated: on narrow cards (< 17rem, e.g. 360px phones) the
                  three figures stack as label / value rows; wider cards keep three columns. */}
              <div className="@container">
                <dl className="grid grid-cols-1 gap-1 rounded-xl bg-muted/50 p-2.5 text-xs @[17rem]:grid-cols-3 @[17rem]:gap-2">
                  <div className="flex min-w-0 items-baseline justify-between gap-2 @[17rem]:block">
                    <dt className="text-muted-foreground">Amount</dt>
                    <dd className="break-words font-semibold tabular-nums text-foreground">
                      {formatInr(r.total_paise)}
                    </dd>
                  </div>
                  <div className="flex min-w-0 items-baseline justify-between gap-2 @[17rem]:block">
                    <dt className="text-muted-foreground">Paid</dt>
                    <dd className="break-words tabular-nums text-foreground">
                      {formatInr(r.paid_paise)}
                    </dd>
                  </div>
                  <div className="flex min-w-0 items-baseline justify-between gap-2 @[17rem]:block @[17rem]:text-right">
                    <dt className="text-muted-foreground">Balance</dt>
                    <dd
                      className={cn(
                        "break-words font-semibold tabular-nums",
                        owes ? "text-destructive" : "text-foreground",
                      )}
                    >
                      {formatInr(r.balance_paise)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 text-xs text-muted-foreground">
                  Due <span className="font-medium text-foreground">{fullDate(r.due_date)}</span>
                  <span className="block">Issued {fullDate(r.issue_date)}</span>
                </p>
                {/* z-10: above the stretched "open" button. */}
                <div className="relative z-10 flex shrink-0 items-center gap-1.5">
                  {onRecordPayment && isInvoicePayable(r) ? (
                    <CardAction
                      label={`Record a payment for ${r.invoice_number}`}
                      onClick={() => onRecordPayment(r)}
                    >
                      <ReceiptIndianRupee className="h-4 w-4" />
                    </CardAction>
                  ) : null}
                  <CardAction
                    label={`Download ${r.invoice_number} as PDF`}
                    disabled={downloadingId === r.id}
                    onClick={() => onDownload(r)}
                  >
                    {downloadingId === r.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileDown className="h-4 w-4" />
                    )}
                  </CardAction>
                  {(onEdit || onVoid) && editable ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-10 w-10 rounded-xl"
                          aria-label={`More actions for ${r.invoice_number}`}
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
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CardAction({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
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
      className="h-10 w-10 rounded-xl"
    >
      {children}
    </Button>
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
