import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  AlertTriangle,
  CalendarClock,
  Download,
  FileText,
  Loader2,
  Plus,
  ReceiptText,
  Search,
  Users,
  Wallet,
  X,
} from "lucide-react";

import { FilterChoiceGroup, FinanceFilterSheet } from "@/components/finance/FinanceFilterSheet";
import { InvoiceDetailDialog } from "@/components/finance/InvoiceDetailDialog";
import { INVOICE_SORT_OPTIONS } from "@/components/finance/invoice-sort";
import { InvoiceFormDialog, VoidInvoiceDialog } from "@/components/finance/InvoiceFormDialog";
import {
  InvoiceTable,
  type InvoiceRow,
  type InvoiceSortKey,
} from "@/components/finance/InvoiceTable";
import { RecordPropertyPaymentDialog } from "@/components/finance/RecordPropertyPaymentDialog";
import type { SortDir } from "@/components/finance/SortableHead";
import { billingPeriodLabel, INVOICE_STATUS_LABEL, invoiceRoomBed } from "@/lib/invoice-display";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { CountPill, FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { FinanceCardTitle, FinancePageHeader } from "@/components/hostel/finance/FinancePageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { downloadCsv } from "@/lib/csv-export";
import { formatInr, formatInrCompact, INVOICE_FILTER_OPTIONS } from "@/lib/finance";
import { useInvoicePdfDownload } from "@/lib/finance-downloads";
import { listPropertyInvoices } from "@/lib/finance.functions";
import { fullDate, usePropertyDuesSummary } from "@/lib/property-finance";
import { formatRange } from "@/lib/report-range";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

/** What the caller may do on the invoice list (UI only — RLS and the server functions re-check). */
export interface InvoicesPermissions {
  canCreate: boolean;
  canEdit: boolean;
  canVoid: boolean;
  canExport: boolean;
  /** record_manual_payment: payments_create (+ invoices_view, which this page needs anyway). */
  canRecordPayment: boolean;
  /** payments_view: can read a payment back, e.g. "Download receipt" after recording. Never a Warden key. */
  canViewPayments: boolean;
}

function plural(n: number, word: string) {
  return `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * The Invoices page, shared by Admin, Warden and Accountant: header, dues
 * KPIs, a searchable / filterable, server-paged invoice table, and the
 * view / create / edit / void dialogs the caller is allowed to use.
 */
export function InvoicesWorkspace({
  propertyId,
  permissions: p,
  initialStatus,
  overdueScope,
  onClearOverdueScope,
  isCreateOpenInitially = false,
  onCreateClosed,
  filtersInSheet = false,
  showKpis = true,
  heading,
}: {
  propertyId: string;
  permissions: InvoicesPermissions;
  /** Preselected status filter (e.g. ?status= from a dashboard link). */
  initialStatus?: string;
  /** Reports drill-down: overdue invoices issued in this period. */
  overdueScope?: { from?: string; to?: string } | null;
  onClearOverdueScope?: () => void;
  isCreateOpenInitially?: boolean;
  /** Called when a Create dialog opened from a link closes (to drop the URL flag). */
  onCreateClosed?: () => void;
  /**
   * Phones (below md): move the status filter and the card list's sort menu into a bottom
   * "Filters" sheet next to the search box. Desktop is unchanged. Off by default (Admin, Warden).
   */
  filtersInSheet?: boolean;
  /**
   * Property-wide dues KPI tiles above the table. Off for the Warden's Cash collection page, which is
   * a collection tool, not a finance report.
   */
  showKpis?: boolean;
  /** Page header text when the default ("Invoices", billing wording) does not fit the caller. */
  heading?: { title: string; description: string };
}) {
  const qc = useQueryClient();
  const listFn = useServerFn(listPropertyInvoices);
  const [status, setStatus] = useState(initialStatus ?? "ALL");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [isExporting, setIsExporting] = useState(false);

  const [createOpen, setCreateOpen] = useState(isCreateOpenInitially && p.canCreate);
  const [editRow, setEditRow] = useState<InvoiceRow | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [voidRow, setVoidRow] = useState<InvoiceRow | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [payInvoiceId, setPayInvoiceId] = useState<string | null>(null);
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [sortKey, setSortKey] = useState<InvoiceSortKey>("issue_date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const invoicePdf = useInvoicePdfDownload();

  const openRecordPayment = (invoiceId: string) => {
    setPayInvoiceId(invoiceId);
    setIsPayOpen(true);
  };

  // Search runs on the server; wait for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const isOverdue = !!overdueScope;
  useEffect(() => setPage(0), [isOverdue, overdueScope?.from, overdueScope?.to]);

  const filter = {
    property_id: propertyId,
    status: status === "ALL" || isOverdue ? undefined : status,
    search: search || undefined,
    sort_by: sortKey,
    sort_dir: sortDir,
    ...(isOverdue
      ? { overdue: true, issue_from: overdueScope?.from, issue_to: overdueScope?.to }
      : {}),
  };

  const q = useQuery({
    queryKey: [
      "invoices",
      propertyId,
      filter.status ?? "ALL",
      search,
      page,
      isOverdue,
      overdueScope?.from,
      overdueScope?.to,
      sortKey,
      sortDir,
    ],
    placeholderData: (prev) => prev,
    queryFn: () => listFn({ data: { ...filter, page, pageSize: PAGE_SIZE } }),
  });
  const rows = (q.data?.rows ?? []) as InvoiceRow[];
  const total = q.data?.total ?? 0;
  const hasFilter = !!search || status !== "ALL" || isOverdue;
  const isDefaultSort = sortKey === "issue_date" && sortDir === "desc";
  const sheetActiveCount = (status !== "ALL" && !isOverdue ? 1 : 0) + (isDefaultSort ? 0 : 1);
  const currentSort = `${sortKey}:${sortDir}`;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["invoices", propertyId] });
    qc.invalidateQueries({ queryKey: ["property-finance", propertyId] });
    qc.invalidateQueries({ queryKey: ["invoice-detail"] });
  };

  // CSV needs every matching invoice, not just this page: a one-shot server fetch (RLS-scoped).
  async function exportCsv() {
    setIsExporting(true);
    try {
      const all = await listFn({ data: { ...filter, page: 0, pageSize: 5000 } });
      downloadCsv(
        `invoices-${new Date().toISOString().slice(0, 10)}.csv`,
        [
          "Invoice #",
          "Resident",
          "Room / bed",
          "Fee plan",
          "Billing period",
          "Issue date",
          "Due date",
          "Status",
          "Amount (INR)",
          "Paid (INR)",
          "Balance (INR)",
          "Notes",
        ],
        (all.rows as InvoiceRow[]).map((r) => [
          r.invoice_number,
          r.students?.full_name ?? "",
          invoiceRoomBed(r) ?? "",
          r.fee_plans?.name ?? "One-off charge",
          billingPeriodLabel(r.billing_period_start, r.billing_period_end),
          r.issue_date,
          r.due_date,
          INVOICE_STATUS_LABEL[r.status] ?? r.status,
          (r.total_paise / 100).toFixed(2),
          (r.paid_paise / 100).toFixed(2),
          (r.balance_paise / 100).toFixed(2),
          r.notes ?? "",
        ]),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't export invoices");
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <FinancePageHeader
        icon={ReceiptText}
        title={heading?.title ?? "Invoices"}
        description={
          heading?.description ?? "Bill residents, track what's owed and correct issued invoices"
        }
        // Only pass actions when one exists: an empty fragment is still truthy and would render an
        // empty (but spaced) actions row — e.g. for a warden who can neither export nor create.
        actions={
          p.canExport || p.canCreate ? (
            <>
              {p.canExport ? (
                <Button
                  variant="outline"
                  className="h-10 gap-2 rounded-xl"
                  onClick={exportCsv}
                  disabled={total === 0 || isExporting}
                  title="Download every invoice matching the current filters as CSV"
                >
                  {isExporting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  Export
                </Button>
              ) : null}
              {p.canCreate ? (
                <Button
                  className="h-10 gap-2 rounded-xl px-4 font-semibold"
                  onClick={() => setCreateOpen(true)}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> Create invoice
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      {showKpis ? <InvoiceKpis propertyId={propertyId} /> : null}

      <Card className="rounded-2xl border-border/80 shadow-card-ambient">
        <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 lg:flex-row lg:items-center lg:justify-between">
          <FinanceCardTitle
            icon={FileText}
            title="All invoices"
            count={q.data ? total : null}
            description="Click an invoice to see its breakdown and payments"
          />
          <div
            className={cn(
              "flex w-full flex-col gap-2 sm:flex-row lg:w-auto",
              filtersInSheet && "max-md:flex-row",
            )}
          >
            <div
              className={cn(
                "relative sm:min-w-0 sm:flex-1 lg:w-72 lg:flex-none",
                filtersInSheet && "min-w-0 flex-1",
              )}
            >
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type={filtersInSheet ? "search" : undefined}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search invoice # or resident…"
                aria-label="Search invoices by number or resident name"
                className="h-10 rounded-xl pl-9"
              />
            </div>
            {filtersInSheet ? (
              <FinanceFilterSheet
                className="md:hidden"
                title="Filter invoices"
                description="Narrow the list by status and choose the order."
                activeCount={sheetActiveCount}
                resultsLabel="Show invoices"
                onReset={() => {
                  if (!isOverdue) setStatus("ALL");
                  setSortKey("issue_date");
                  setSortDir("desc");
                  setPage(0);
                }}
              >
                <FilterChoiceGroup
                  label="Status"
                  value={isOverdue ? "ALL" : status}
                  disabled={isOverdue}
                  hint={
                    isOverdue ? "Showing overdue invoices — clear that filter first." : undefined
                  }
                  options={INVOICE_FILTER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  onChange={(v) => {
                    setStatus(v);
                    setPage(0);
                  }}
                />
                <FilterChoiceGroup
                  label="Sort by"
                  value={
                    INVOICE_SORT_OPTIONS.some((o) => o.value === currentSort) ? currentSort : ""
                  }
                  options={INVOICE_SORT_OPTIONS}
                  onChange={(v) => {
                    const o = INVOICE_SORT_OPTIONS.find((x) => x.value === v);
                    if (!o) return;
                    setSortKey(o.key);
                    setSortDir(o.dir);
                    setPage(0);
                  }}
                />
              </FinanceFilterSheet>
            ) : null}
            <Select
              value={status}
              disabled={isOverdue}
              onValueChange={(v) => {
                setStatus(v);
                setPage(0);
              }}
            >
              <SelectTrigger
                className={cn("h-10 rounded-xl sm:w-48", filtersInSheet && "max-md:hidden")}
                aria-label="Filter by status"
              >
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {INVOICE_FILTER_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {isOverdue ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
                Overdue invoices — past their due date with a balance still owed
                {overdueScope?.from && overdueScope.to
                  ? `, issued ${formatRange({ from: overdueScope.from, to: overdueScope.to })}`
                  : ""}
              </span>
              {onClearOverdueScope ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg"
                  onClick={onClearOverdueScope}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear filter
                </Button>
              ) : null}
            </div>
          ) : null}

          {q.isLoading ? (
            <div className="space-y-2" aria-busy="true" aria-label="Loading invoices">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-lg" />
              ))}
            </div>
          ) : q.isError ? (
            <div className="py-10 text-center" role="alert">
              <p className="text-sm text-muted-foreground">
                {q.error instanceof Error ? q.error.message : "Couldn't load invoices."}
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}>
                Try again
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center py-12 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
                <ReceiptText className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">
                {hasFilter ? "No invoices match" : "No invoices yet"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasFilter
                  ? "Try another search or status."
                  : "Invoices are generated each billing cycle from residents' fee plans."}
              </p>
            </div>
          ) : (
            <>
              <InvoiceTable
                rows={rows}
                isFetching={q.isFetching}
                sortKey={sortKey}
                sortDir={sortDir}
                onSort={(key, dir) => {
                  setSortKey(key);
                  setSortDir(dir);
                  setPage(0);
                }}
                onView={(r) => setViewId(r.id)}
                onDownload={(r) => void invoicePdf.download(r.id)}
                downloadingId={invoicePdf.downloadingId}
                onRecordPayment={p.canRecordPayment ? (r) => openRecordPayment(r.id) : undefined}
                onEdit={
                  p.canEdit
                    ? (r) => {
                        setEditRow(r);
                        setIsEditOpen(true);
                      }
                    : undefined
                }
                onVoid={p.canVoid ? setVoidRow : undefined}
                hideMobileSort={filtersInSheet}
              />
              {total > PAGE_SIZE ? (
                <div className="border-t border-border/60 pt-2">
                  <PaginationBar
                    page={page}
                    pageSize={PAGE_SIZE}
                    total={total}
                    onPageChange={setPage}
                  />
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {p.canCreate ? (
        <InvoiceFormDialog
          open={createOpen}
          onOpenChange={(open) => {
            setCreateOpen(open);
            if (!open) onCreateClosed?.();
          }}
          propertyId={propertyId}
          onSaved={refresh}
        />
      ) : null}
      {p.canEdit ? (
        <InvoiceFormDialog
          open={isEditOpen}
          onOpenChange={setIsEditOpen}
          propertyId={propertyId}
          invoice={editRow}
          onRecordPayment={
            p.canRecordPayment && editRow
              ? () => {
                  setIsEditOpen(false);
                  openRecordPayment(editRow.id);
                }
              : undefined
          }
          onVoid={
            p.canVoid && editRow
              ? () => {
                  setIsEditOpen(false);
                  setVoidRow(editRow);
                }
              : undefined
          }
          onSaved={refresh}
        />
      ) : null}
      {p.canVoid ? (
        <VoidInvoiceDialog
          invoice={voidRow}
          onOpenChange={(open) => !open && setVoidRow(null)}
          onVoided={refresh}
        />
      ) : null}
      {p.canRecordPayment ? (
        <RecordPropertyPaymentDialog
          open={isPayOpen}
          onOpenChange={setIsPayOpen}
          propertyId={propertyId}
          initialInvoiceId={payInvoiceId}
          canDownloadReceipt={p.canViewPayments}
        />
      ) : null}
      {viewId ? (
        <InvoiceDetailDialog
          invoiceId={viewId}
          onOpenChange={(open) => !open && setViewId(null)}
          onRecordPayment={
            p.canRecordPayment
              ? () => {
                  const id = viewId;
                  setViewId(null);
                  openRecordPayment(id);
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

/** Outstanding, overdue, due-this-week and open-invoice figures (invoices_view, which this page needs anyway). */
function InvoiceKpis({ propertyId }: { propertyId: string }) {
  const duesQ = usePropertyDuesSummary(propertyId);
  const d = duesQ.data;
  const common = {
    isLoading: duesQ.isLoading,
    isError: duesQ.isError,
    onRetry: () => duesQ.refetch(),
  };
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <FinanceKpiTile
        {...common}
        icon={Wallet}
        label="Outstanding"
        value={formatInrCompact(d?.pendingPaise ?? 0)}
        valueTitle={formatInr(d?.pendingPaise ?? 0)}
        badge={
          d ? (
            <CountPill icon={Users} tone={d.pendingResidents > 0 ? "warning" : "muted"}>
              {plural(d.pendingResidents, "resident")}
            </CountPill>
          ) : null
        }
        caption="Balance still owed on open invoices"
      />
      <FinanceKpiTile
        {...common}
        icon={AlertTriangle}
        label="Overdue"
        value={formatInrCompact(d?.overduePaise ?? 0)}
        valueTitle={formatInr(d?.overduePaise ?? 0)}
        caption="Past the due date and not yet paid"
      />
      <FinanceKpiTile
        {...common}
        icon={CalendarClock}
        label="Due this week"
        value={formatInrCompact(d?.weekPaise ?? 0)}
        valueTitle={formatInr(d?.weekPaise ?? 0)}
        badge={
          d ? (
            <CountPill icon={Users} tone={d.weekResidents > 0 ? "warning" : "muted"}>
              {plural(d.weekResidents, "resident")}
            </CountPill>
          ) : null
        }
        caption={d ? `Due today to ${fullDate(d.weekEnd)}` : "Next 7 days"}
      />
      <FinanceKpiTile
        {...common}
        icon={FileText}
        label="Open invoices"
        value={(d?.openInvoices ?? 0).toLocaleString("en-IN")}
        caption="Payment pending, partly paid or overdue"
      />
    </div>
  );
}
