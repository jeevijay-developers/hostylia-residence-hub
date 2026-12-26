import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
  AlertTriangle,
  ArrowUpDown,
  Banknote,
  CalendarCheck,
  CircleEllipsis,
  CreditCard,
  Download,
  FileText,
  FlaskConical,
  Globe,
  History,
  Landmark,
  Loader2,
  Search,
  Smartphone,
  X,
  type LucideIcon,
} from "lucide-react";

import { FilterChoiceGroup, FinanceFilterSheet } from "@/components/finance/FinanceFilterSheet";
import { PaymentStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { SortableHead, type SortDir } from "@/components/finance/SortableHead";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { FinanceCardTitle } from "@/components/hostel/finance/FinancePageHeader";
import { Badge } from "@/components/ui/badge";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import {
  fillStudentEmbeds,
  matchStudentIdsByName,
  nameEmbed,
} from "@/lib/student-finance-directory";
import { formatInr } from "@/lib/finance";
import { useReceiptDownload } from "@/lib/finance-downloads";
import { fullDate, humanize } from "@/lib/property-finance";
import { cn, getErrorMessage } from "@/lib/utils";

const PAYMENTS_PAGE_SIZE = 20;

type PaymentSortKey = "date" | "amount" | "number";

/** Status filter groups (stored statuses are unchanged). */
const STATUS_FILTERS = [
  { value: "ALL", label: "All statuses", statuses: null },
  { value: "SUCCESSFUL", label: "Successful", statuses: ["CAPTURED"] },
  { value: "PENDING", label: "Pending", statuses: ["CREATED", "PENDING", "AUTHORIZED"] },
  { value: "FAILED", label: "Failed / cancelled", statuses: ["FAILED", "CANCELLED"] },
  { value: "REFUNDED", label: "Refunded", statuses: ["PARTIALLY_REFUNDED", "REFUNDED"] },
  // Not a stored status: the flag the gateway functions put in payments.metadata.
  { value: "REVIEW", label: "Needs review", statuses: null },
] as const;

const PAYMENT_MODE_META: Record<string, { label: string; icon: LucideIcon }> = {
  CASH: { label: "Cash", icon: Banknote },
  UPI: { label: "UPI", icon: Smartphone },
  BANK_TRANSFER: { label: "Bank transfer", icon: Landmark },
  CHEQUE: { label: "Cheque", icon: FileText },
  CARD: { label: "Card", icon: CreditCard },
  NETBANKING: { label: "Netbanking", icon: Globe },
  OTHER: { label: "Other", icon: CircleEllipsis },
};
const MODE_FILTERS = [
  "ALL",
  "CASH",
  "UPI",
  "BANK_TRANSFER",
  "CHEQUE",
  "CARD",
  "NETBANKING",
  "OTHER",
];

interface PaymentRow {
  id: string;
  payment_number: string;
  mode: string;
  amount_paise: number;
  status: string;
  provider: string | null;
  paid_at: string | null;
  created_at: string;
  offline_reference: string | null;
  provider_payment_ref: string | null;
  cheque_date: string | null;
  notes: string | null;
  student_id: string;
  metadata: unknown;
  students: { full_name: string } | null;
  invoices: { invoice_number: string } | null;
}

/** The review flag in payments.metadata, written by fn_record_gateway_payment / fn_flag_external_refund. */
const reviewFlagSchema = z.object({
  needs_reconciliation: z.literal(true),
  reconciliation_reason: z.string().nullish().catch(null),
  overpaid_paise: z.number().nullish().catch(null),
  external_refunds: z
    .array(z.object({ amount_paise: z.number() }))
    .nullish()
    .catch(null),
  activation_error: z.string().nullish().catch(null),
});

/**
 * Why staff must check this payment, in plain words; null when there is nothing to check. One payment can
 * carry several flags while only one reason is stored (a later one replaces it, and a failed activation
 * keeps the earlier reason), so the other keys decide too. Same rules as the mobile app's
 * paymentReviewLines.
 */
function reviewNote(metadata: unknown): string | null {
  const flag = reviewFlagSchema.safeParse(metadata);
  if (!flag.success) return null;
  const { reconciliation_reason: reason, overpaid_paise, external_refunds } = flag.data;
  const overpaid = overpaid_paise ?? 0;
  const refunded = (external_refunds ?? []).reduce((sum, r) => sum + r.amount_paise, 0);
  const notes: string[] = [];
  if (reason === "invoice_not_payable") {
    notes.push("The invoice was already paid or closed. If this is a double payment, refund it.");
  } else if (overpaid > 0 || reason === "exceeds_balance") {
    const extra = overpaid > 0 ? formatInr(overpaid) : "Some of this";
    notes.push(`${extra} is more than the balance due. Refund the extra amount.`);
  }
  if (reason === "stale_order") {
    notes.push("Paid on an outdated checkout. Compare the amount with the invoice.");
  }
  if (reason === "activation_failed" || flag.data.activation_error) {
    notes.push(
      "The payment is recorded, but the stay was not activated. Check the bed and the allocation.",
    );
  }
  if (refunded > 0 || reason === "refunded_outside_app") {
    const amount = refunded > 0 ? formatInr(refunded) : "Money";
    notes.push(`${amount} was refunded from the Easebuzz dashboard. The invoice was not changed.`);
  }
  return notes.length > 0 ? notes.join(" ") : "Compare this payment with its invoice.";
}

/** PostgREST .or() treats , ( ) as syntax; keep search text to plain characters. */
function cleanSearch(value: string) {
  return value.replace(/[,()%*\\]/g, " ").trim();
}

/**
 * Payment history for a property: searchable, filterable by status and
 * method, server-paged, with receipt downloads. Its columns are the fields the
 * Record payment form captures (invoice, method, amount, reference / cheque
 * date, notes) plus what the system adds (number, resident, date, status).
 * Payments are financial records and are never edited — a wrong payment is
 * corrected with a refund.
 */
export function PaymentHistoryPanel({
  propertyId,
  onlyCapturedToday,
  onClearToday,
  filtersInSheet = false,
}: {
  propertyId: string;
  /** Today's successful payments only (the Dashboard's "Today's Collection" tile). */
  onlyCapturedToday?: boolean;
  onClearToday?: () => void;
  /**
   * Phones (below md): status, method and sort move into a bottom "Filters" sheet next to the
   * search box. Desktop is unchanged. Off by default (Admin, Warden).
   */
  filtersInSheet?: boolean;
}) {
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState("ALL");
  const [mode, setMode] = useState("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<PaymentSortKey>("date");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const onSort = (key: PaymentSortKey, dir: SortDir) => {
    setSortKey(key);
    setSortDir(dir);
    setPage(0);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(cleanSearch(searchInput));
      setPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const q = useQuery({
    queryKey: [
      "payments",
      propertyId,
      page,
      onlyCapturedToday,
      status,
      mode,
      search,
      sortKey,
      sortDir,
    ],
    placeholderData: (prev) => prev,
    queryFn: async () => {
      // Base table for Admins / Wardens; the finance directory for a finance-only Accountant (B25).
      const studentIds = search ? await matchStudentIdsByName(supabase, propertyId, search) : [];
      let query = supabase
        .from("payments")
        .select(
          "id, payment_number, mode, amount_paise, status, provider, paid_at, created_at, offline_reference, provider_payment_ref, cheque_date, notes, metadata, student_id, students(full_name), invoices(invoice_number)",
          { count: "exact" },
        )
        .eq("property_id", propertyId)
        .range(page * PAYMENTS_PAGE_SIZE, page * PAYMENTS_PAGE_SIZE + PAYMENTS_PAGE_SIZE - 1);
      const ascending = sortDir === "asc";
      if (sortKey === "amount") query = query.order("amount_paise", { ascending });
      else if (sortKey === "number") query = query.order("payment_number", { ascending });
      // "Date" shows paid_at (falling back to created_at); unpaid attempts sort last.
      else query = query.order("paid_at", { ascending, nullsFirst: false });
      // Tie-breaker so paging is stable.
      query = query.order("created_at", { ascending: false }).order("id", { ascending: true });
      const group = STATUS_FILTERS.find((f) => f.value === status)?.statuses;
      if (group) query = query.in("status", [...group]);
      if (status === "REVIEW") query = query.eq("metadata->>needs_reconciliation", "true");
      if (mode !== "ALL") query = query.eq("mode", mode);
      if (search) {
        const ids = studentIds.length
          ? studentIds.join(",")
          : "00000000-0000-0000-0000-000000000000";
        query = query.or(`payment_number.ilike.%${search}%,student_id.in.(${ids})`);
      }
      if (onlyCapturedToday) {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        // Matches the Dashboard "Today's Collection" tile (simulated payments excluded).
        query = query
          .eq("status", "CAPTURED")
          .or("provider.is.null,provider.neq.simulated")
          .gte("paid_at", startOfToday.toISOString());
      }
      const { data, error, count } = await query;
      if (error) throw new Error("We couldn't load payments. Please try again.");
      const rows: PaymentRow[] = await fillStudentEmbeds(
        supabase,
        data ?? [],
        (r) => r.students,
        nameEmbed,
      );
      return { rows, total: count ?? 0 };
    },
  });

  const { downloadingId, download } = useReceiptDownload();
  const rows = q.data?.rows ?? [];
  const total = q.data?.total ?? 0;
  const hasFilter = !!search || status !== "ALL" || mode !== "ALL" || !!onlyCapturedToday;
  const currentSort = `${sortKey}:${sortDir}`;
  const sheetActiveCount =
    (status !== "ALL" && !onlyCapturedToday ? 1 : 0) +
    (mode !== "ALL" ? 1 : 0) +
    (currentSort === "date:desc" ? 0 : 1);

  return (
    <Card className="min-w-0 rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-3 xl:flex-row xl:items-center xl:justify-between">
        <FinanceCardTitle
          icon={History}
          title="Payment history"
          count={q.data ? total : null}
          description="Every payment received for this property"
        />
        <div
          className={cn(
            "flex w-full flex-col gap-2 sm:flex-row xl:w-auto",
            filtersInSheet && "max-md:flex-row",
          )}
        >
          <div
            className={cn(
              "relative sm:min-w-0 sm:flex-1 xl:w-64 xl:flex-none",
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
              placeholder="Search payment # or resident…"
              aria-label="Search payments by number or resident name"
              className="h-10 rounded-xl pl-9"
            />
          </div>
          {filtersInSheet ? (
            <FinanceFilterSheet
              className="md:hidden"
              title="Filter payments"
              description="Narrow the history by status and method, and choose the order."
              activeCount={sheetActiveCount}
              resultsLabel="Show payments"
              onReset={() => {
                if (!onlyCapturedToday) setStatus("ALL");
                setMode("ALL");
                onSort("date", "desc");
              }}
            >
              <FilterChoiceGroup
                label="Status"
                // Today-only mode always means successful payments, so show that as the
                // (locked) choice rather than the hidden status state.
                value={onlyCapturedToday ? "SUCCESSFUL" : status}
                disabled={!!onlyCapturedToday}
                hint={
                  onlyCapturedToday
                    ? "Showing today's successful payments only. Show all payments to change the status."
                    : undefined
                }
                options={STATUS_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
                onChange={(v) => {
                  setStatus(v);
                  setPage(0);
                }}
              />
              {onlyCapturedToday && onClearToday ? (
                <Button
                  type="button"
                  variant="outline"
                  className="-mt-2 h-10 rounded-xl"
                  onClick={onClearToday}
                >
                  <X className="h-4 w-4" aria-hidden="true" /> Show all payments
                </Button>
              ) : null}
              <FilterChoiceGroup
                label="Payment method"
                value={mode}
                options={MODE_FILTERS.map((m) => ({
                  value: m,
                  label: m === "ALL" ? "All methods" : (PAYMENT_MODE_META[m]?.label ?? humanize(m)),
                }))}
                onChange={(v) => {
                  setMode(v);
                  setPage(0);
                }}
              />
              <FilterChoiceGroup
                label="Sort by"
                value={MOBILE_SORTS.some((o) => o.value === currentSort) ? currentSort : ""}
                options={MOBILE_SORTS}
                onChange={(v) => {
                  const o = MOBILE_SORTS.find((x) => x.value === v);
                  if (o) onSort(o.key, o.dir);
                }}
              />
            </FinanceFilterSheet>
          ) : null}
          <Select
            value={status}
            disabled={!!onlyCapturedToday}
            onValueChange={(v) => {
              setStatus(v);
              setPage(0);
            }}
          >
            <SelectTrigger
              className={cn("h-10 rounded-xl sm:w-40", filtersInSheet && "max-md:hidden")}
              aria-label="Filter by status"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FILTERS.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={mode}
            onValueChange={(v) => {
              setMode(v);
              setPage(0);
            }}
          >
            <SelectTrigger
              className={cn("h-10 rounded-xl sm:w-40", filtersInSheet && "max-md:hidden")}
              aria-label="Filter by payment method"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MODE_FILTERS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m === "ALL" ? "All methods" : (PAYMENT_MODE_META[m]?.label ?? humanize(m))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {onlyCapturedToday ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info/30 bg-info/10 px-3 py-2 text-sm text-foreground"
          >
            <span className="flex items-center gap-2">
              <CalendarCheck className="h-4 w-4 shrink-0 text-info" aria-hidden="true" />
              Showing today's successful payments only
            </span>
            {onClearToday ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={cn("h-8 rounded-lg", filtersInSheet && "max-md:h-10 max-md:rounded-xl")}
                onClick={onClearToday}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Show all
              </Button>
            ) : null}
          </div>
        ) : null}

        {q.isLoading ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading payments">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-lg" />
            ))}
          </div>
        ) : q.isError ? (
          <div className="py-10 text-center" role="alert">
            <p className="text-sm text-muted-foreground">
              {getErrorMessage(q.error, "We couldn't load payments. Please try again.")}
            </p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}>
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
              <History className="h-6 w-6" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              {hasFilter ? "No payments match" : "No payments recorded yet"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {hasFilter
                ? "Try another search or filter."
                : "Online and offline payments for this property will appear here."}
            </p>
          </div>
        ) : (
          <>
            {/* Phones: one card per payment (a nine-column table would only scroll sideways). */}
            <div className={cn("space-y-3 md:hidden", q.isFetching && "opacity-70")}>
              {filtersInSheet ? null : (
                <Select
                  value={
                    MOBILE_SORTS.some((o) => o.value === `${sortKey}:${sortDir}`)
                      ? `${sortKey}:${sortDir}`
                      : undefined
                  }
                  onValueChange={(v) => {
                    const o = MOBILE_SORTS.find((x) => x.value === v);
                    if (o) onSort(o.key, o.dir);
                  }}
                >
                  <SelectTrigger className="h-10 rounded-xl" aria-label="Sort payments">
                    <span className="flex items-center gap-2">
                      <ArrowUpDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <SelectValue placeholder="Sort" />
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    {MOBILE_SORTS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <ul className="space-y-3">
                {rows.map((p) => (
                  <PaymentCard
                    key={p.id}
                    p={p}
                    isDownloading={downloadingId === p.id}
                    onDownload={() => void download(p.id)}
                  />
                ))}
              </ul>
            </div>
            <div className={cn("hidden overflow-x-auto md:block", q.isFetching && "opacity-70")}>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <SortableHead
                      label="Payment"
                      sortKey="number"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={onSort}
                    />
                    <TableHead>Resident</TableHead>
                    <TableHead>Invoice</TableHead>
                    <TableHead>Method</TableHead>
                    <TableHead>Reference / notes</TableHead>
                    <SortableHead
                      label="Date"
                      sortKey="date"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={onSort}
                    />
                    <TableHead>Status</TableHead>
                    <SortableHead
                      label="Amount"
                      sortKey="amount"
                      activeKey={sortKey}
                      dir={sortDir}
                      onSort={onSort}
                      align="right"
                    />
                    <TableHead className="w-[1%] text-right">
                      <span className="sr-only">Receipt</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((p) => (
                    <PaymentTableRow
                      key={p.id}
                      p={p}
                      isDownloading={downloadingId === p.id}
                      onDownload={() => void download(p.id)}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
            {total > PAYMENTS_PAGE_SIZE ? (
              <div className="border-t border-border/60 pt-2">
                <PaginationBar
                  page={page}
                  pageSize={PAYMENTS_PAGE_SIZE}
                  total={total}
                  onPageChange={setPage}
                />
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const MOBILE_SORTS: ReadonlyArray<{
  value: string;
  label: string;
  key: PaymentSortKey;
  dir: SortDir;
}> = [
  { value: "date:desc", label: "Newest first", key: "date", dir: "desc" },
  { value: "date:asc", label: "Oldest first", key: "date", dir: "asc" },
  { value: "amount:desc", label: "Highest amount", key: "amount", dir: "desc" },
  { value: "amount:asc", label: "Lowest amount", key: "amount", dir: "asc" },
  { value: "number:asc", label: "Payment number", key: "number", dir: "asc" },
];

/** What a payment row / card shows besides the raw columns. */
function paymentDisplay(p: PaymentRow) {
  const modeMeta = PAYMENT_MODE_META[p.mode] ?? { label: humanize(p.mode), icon: CircleEllipsis };
  const reference = p.offline_reference || p.provider_payment_ref;
  const detail = [p.cheque_date ? `Cheque dated ${fullDate(p.cheque_date)}` : null, p.notes]
    .filter(Boolean)
    .join(" · ");
  const hasReceipt = ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"].includes(p.status);
  return { modeMeta, reference, detail, hasReceipt, review: reviewNote(p.metadata) };
}

/** "Needs review" badge and the reason, on payments the gateway functions flagged. */
function PaymentReviewNote({ note, className }: { note: string; className?: string }) {
  return (
    <span className={cn("flex flex-col items-start gap-1", className)}>
      <Badge variant="warning" className="gap-1 px-1.5 py-0 text-[11px]">
        <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Needs review
      </Badge>
      <span className="text-xs text-foreground">{note}</span>
    </span>
  );
}

function ReceiptButton({
  p,
  isDownloading,
  onDownload,
  className,
}: {
  p: PaymentRow;
  isDownloading: boolean;
  onDownload: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className={cn("h-8 w-8 rounded-lg", className)}
      disabled={isDownloading}
      onClick={onDownload}
      aria-label={`Download receipt for ${p.payment_number}`}
      title="Download receipt"
    >
      {isDownloading ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-4 w-4" aria-hidden="true" />
      )}
    </Button>
  );
}

/** One payment as a card (phones): number, status, resident, method, reference, date and amount. */
function PaymentCard({
  p,
  isDownloading,
  onDownload,
}: {
  p: PaymentRow;
  isDownloading: boolean;
  onDownload: () => void;
}) {
  const { modeMeta, reference, detail, hasReceipt, review } = paymentDisplay(p);
  const ModeIcon = modeMeta.icon;
  return (
    <li className="space-y-3 rounded-2xl border border-border/80 bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 font-mono text-sm font-semibold text-foreground">
            {p.payment_number}
            {p.provider === "simulated" ? (
              <Badge variant="warning" className="gap-1 px-1.5 py-0 text-[10px]">
                <FlaskConical className="h-3 w-3" aria-hidden="true" /> Test
              </Badge>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {fullDate(p.paid_at ?? p.created_at)}
            {p.invoices?.invoice_number ? (
              <>
                {" · "}
                <span className="font-mono">{p.invoices.invoice_number}</span>
              </>
            ) : null}
          </p>
        </div>
        <PaymentStatusPill status={p.status} className="shrink-0" />
      </div>
      {review ? <PaymentReviewNote note={review} /> : null}
      <ResidentAvatar id={p.student_id} name={p.students?.full_name ?? "Unknown resident"} />
      {reference || detail ? (
        <div className="min-w-0 text-xs">
          {reference ? <p className="truncate text-foreground">Ref {reference}</p> : null}
          {detail ? <p className="line-clamp-2 text-muted-foreground">{detail}</p> : null}
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-foreground">
          <ModeIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{modeMeta.label}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <span className="font-display text-lg font-semibold tabular-nums text-foreground">
            {formatInr(p.amount_paise)}
          </span>
          {hasReceipt ? (
            <ReceiptButton
              p={p}
              isDownloading={isDownloading}
              onDownload={onDownload}
              className="h-10 w-10 rounded-xl"
            />
          ) : null}
        </span>
      </div>
    </li>
  );
}

function PaymentTableRow({
  p,
  isDownloading,
  onDownload,
}: {
  p: PaymentRow;
  isDownloading: boolean;
  onDownload: () => void;
}) {
  const { modeMeta, reference, detail, hasReceipt, review } = paymentDisplay(p);
  const ModeIcon = modeMeta.icon;
  return (
    <TableRow>
      <TableCell>
        <span className="flex items-center gap-1.5 whitespace-nowrap font-mono text-xs font-medium text-foreground">
          {p.payment_number}
          {p.provider === "simulated" ? (
            <Badge variant="warning" className="gap-1 px-1.5 py-0 text-[10px]">
              <FlaskConical className="h-3 w-3" aria-hidden="true" /> Test
            </Badge>
          ) : null}
        </span>
      </TableCell>
      <TableCell>
        <ResidentAvatar id={p.student_id} name={p.students?.full_name ?? "Unknown resident"} />
      </TableCell>
      <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
        {p.invoices?.invoice_number ?? "—"}
      </TableCell>
      <TableCell>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground">
          <ModeIcon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {modeMeta.label}
        </span>
      </TableCell>
      <TableCell className="max-w-[220px]">
        <span className="block truncate text-foreground" title={reference ?? undefined}>
          {reference ?? "—"}
        </span>
        {detail ? (
          <span className="block truncate text-xs text-muted-foreground" title={detail}>
            {detail}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">
        {fullDate(p.paid_at ?? p.created_at)}
      </TableCell>
      <TableCell>
        <PaymentStatusPill status={p.status} />
        {review ? <PaymentReviewNote note={review} className="mt-1.5 w-56" /> : null}
      </TableCell>
      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums text-foreground">
        {formatInr(p.amount_paise)}
      </TableCell>
      <TableCell className="text-right">
        {hasReceipt ? (
          <ReceiptButton p={p} isDownloading={isDownloading} onDownload={onDownload} />
        ) : null}
      </TableCell>
    </TableRow>
  );
}
