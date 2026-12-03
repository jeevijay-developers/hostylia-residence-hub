import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  CalendarClock,
  CircleCheck,
  FileText,
  Hourglass,
  ListChecks,
  Percent,
  Undo2,
  Wallet,
  Coins,
} from "lucide-react";

import { InvoiceStatusPill, ResidentAvatar } from "@/components/finance/FinanceStatusPills";
import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { DsoChart } from "@/components/reports/charts";
import { DateRangeFilter } from "@/components/reports/DateRangeFilter";
import { ExportButton } from "@/components/reports/ExportButton";
import { ReportCard } from "@/components/reports/ReportSection";
import { ReportTable, type Column } from "@/components/reports/ReportTable";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { CsvColumn } from "@/lib/csv";
import { formatInr, formatInrCompact } from "@/lib/finance";
import { fullDate } from "@/lib/property-finance";
import { currentMonthRange, formatRange, type DateRange } from "@/lib/report-range";
import {
  exportAgingInvoices,
  getAgingBuckets,
  getCollectionReport,
  listAgingInvoices,
  type AgingInvoice,
} from "@/lib/reports.functions";
import { cn } from "@/lib/utils";

const AGING_PAGE_SIZE = 25;

interface AgingRow extends Record<string, unknown> {
  id: string;
  invoice_number: string;
  student_name: string | null;
  due_date: string;
  days_overdue: number;
  aging_bucket: string;
  balance_paise: number;
  status: string;
}

const BUCKET_META: Record<string, { label: string; icon: typeof CircleCheck; className: string }> =
  {
    current: { label: "Not yet due", icon: CircleCheck, className: "bg-success/10 text-success" },
    "0-30": { label: "1–30 days", icon: Hourglass, className: "bg-info/10 text-info" },
    "31-60": { label: "31–60 days", icon: Hourglass, className: "bg-warning/10 text-warning" },
    "60+": {
      label: "60+ days",
      icon: AlertTriangle,
      className: "bg-destructive/10 text-destructive",
    },
  };

function BucketPill({ bucket }: { bucket: string }) {
  const meta = BUCKET_META[bucket] ?? {
    label: bucket,
    icon: Hourglass,
    className: "bg-muted text-muted-foreground",
  };
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        meta.className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

// The aging list keeps its server order (most days overdue first), so its columns are not sortable.
const agingCols: Column<AgingRow>[] = [
  {
    key: "invoice_number",
    header: "Invoice",
    render: (r) => <span className="font-mono text-xs font-medium">{r.invoice_number}</span>,
  },
  {
    key: "student_name",
    header: "Resident",
    render: (r) => <ResidentAvatar id={r.id} name={r.student_name ?? "Unknown resident"} />,
  },
  { key: "due_date", header: "Due", render: (r) => fullDate(r.due_date) },
  { key: "days_overdue", header: "Days overdue", align: "right" },
  { key: "aging_bucket", header: "Bucket", render: (r) => <BucketPill bucket={r.aging_bucket} /> },
  {
    key: "balance_paise",
    header: "Outstanding",
    align: "right",
    render: (r) => <span className="font-semibold">{formatInr(r.balance_paise)}</span>,
  },
  { key: "status", header: "Status", render: (r) => <InvoiceStatusPill status={r.status} /> },
];

const agingCsv: CsvColumn<AgingRow>[] = [
  { key: "invoice_number", label: "Invoice #" },
  { key: "student_name", label: "Student", format: (v) => String(v ?? "") },
  { key: "due_date", label: "Due" },
  { key: "days_overdue", label: "Days overdue" },
  { key: "aging_bucket", label: "Bucket" },
  {
    key: "balance_paise",
    label: "Outstanding (INR)",
    format: (v) => (Number(v) / 100).toFixed(2),
  },
  { key: "status", label: "Status" },
];

/** 78.5 -> "78.5%", 100 -> "100%", 33.333 -> "33.33%". */
function pct(value: number): string {
  return `${Number(value.toFixed(2))}%`;
}

/**
 * Reports > Collections & aging. The KPIs describe ONE cohort: the invoices issued in the selected
 * period (by issue date, IST; default the current month). Billed, received (CAPTURED), refunded
 * (COMPLETED), the collection rate, pending and overdue all refer to those invoices, whenever the
 * payments / refunds happened. The aging chart and the unpaid-invoice list are all-time (every
 * unpaid invoice of the property), since "days overdue" describes today. Everything is aggregated
 * in the database with the caller's own rights, so no invoice is dropped by a row limit.
 */
export function CollectionsAgingPanel({
  propertyId,
  showExport = true,
  onOpenOverdue,
  kpiGridClassName,
}: {
  propertyId: string;
  showExport?: boolean;
  /** Opens the overdue invoices for the chosen period (a page this caller may open). */
  onOpenOverdue?: (range: DateRange) => void;
  /**
   * Extra classes merged onto the KPI grid (e.g. "grid-cols-2" for two-up tiles on phones).
   * Omitted = the original one-column phone layout (Admin, unchanged).
   */
  kpiGridClassName?: string;
}) {
  const collectionFn = useServerFn(getCollectionReport);
  const bucketsFn = useServerFn(getAgingBuckets);
  const listFn = useServerFn(listAgingInvoices);
  const exportFn = useServerFn(exportAgingInvoices);

  // The default is the current month (IST).
  const [range, setRange] = useState<DateRange>(() => currentMonthRange());
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [propertyId]);

  const collectionQ = useQuery({
    queryKey: ["report-collection", propertyId, range.from, range.to],
    queryFn: () =>
      collectionFn({ data: { property_id: propertyId, from: range.from, to: range.to } }),
  });
  const bucketsQ = useQuery({
    queryKey: ["report-aging-buckets", propertyId],
    queryFn: () => bucketsFn({ data: { property_id: propertyId } }),
  });
  const listQ = useQuery({
    queryKey: ["report-aging-list", propertyId, page],
    queryFn: () => listFn({ data: { property_id: propertyId, page, pageSize: AGING_PAGE_SIZE } }),
  });

  const c = collectionQ.data;
  const rows: AgingRow[] = (listQ.data?.rows ?? []).map((r) => ({ ...r }));
  const total = listQ.data?.total ?? 0;
  const kpi = {
    isLoading: collectionQ.isLoading,
    isError: collectionQ.isError,
    onRetry: () => collectionQ.refetch(),
  };
  const money = (paise: number | undefined) => ({
    value: formatInrCompact(paise ?? 0),
    valueTitle: formatInr(paise ?? 0),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Figures for invoices issued{" "}
          <span className="font-medium text-foreground">{formatRange(range)}</span> (IST)
        </p>
        <DateRangeFilter value={range} onChange={setRange} />
      </div>

      <div
        className={cn(
          "grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3",
          kpiGridClassName,
        )}
      >
        <FinanceKpiTile
          {...kpi}
          {...money(c?.billed_paise)}
          icon={FileText}
          label="Total billed"
          caption={
            c
              ? `${n(c.eligible_invoice_count)} invoice${c.eligible_invoice_count === 1 ? "" : "s"} issued in this period`
              : "Invoices issued in this period"
          }
        />
        <FinanceKpiTile
          {...kpi}
          {...money(c?.received_paise)}
          icon={Wallet}
          label="Payments received"
          caption="Successful payments on these invoices"
        />
        <FinanceKpiTile
          {...kpi}
          {...money(c?.refunded_paise)}
          icon={Undo2}
          label="Refunded"
          caption="Completed refunds on these invoices"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Percent}
          label="Collection rate"
          value={pct(c?.collection_rate_pct ?? 0)}
          caption={
            c && c.billed_paise > 0
              ? `${formatInrCompact(c.collected_paise)} collected of ${formatInrCompact(c.billed_paise)} billed (net of refunds)`
              : "No billed invoices in this period"
          }
        />
        <FinanceKpiTile
          {...kpi}
          {...money(c?.pending_paise)}
          icon={Coins}
          label="Pending payments"
          caption="Billed in this period, not yet collected"
        />
        <FinanceKpiTile
          {...kpi}
          icon={AlertTriangle}
          label="Overdue invoices"
          value={n(c?.overdue_count ?? 0)}
          caption={
            c && c.due_unpaid_count > 0
              ? `${formatInrCompact(c.overdue_balance_paise)} overdue · ${pct(c.overdue_pct)} of ${n(c.due_unpaid_count)} unpaid${onOpenOverdue ? " · open list" : ""}`
              : "No unpaid invoices in this period"
          }
          onClick={
            onOpenOverdue && c && c.overdue_count > 0 ? () => onOpenOverdue(range) : undefined
          }
          actionLabel={
            c
              ? `View ${c.overdue_count} overdue invoice${c.overdue_count === 1 ? "" : "s"}`
              : undefined
          }
        />
      </div>

      <ReportCard
        icon={CalendarClock}
        title="Aging buckets"
        description="Every unpaid balance by days overdue — not limited to the period above"
      >
        {bucketsQ.isLoading ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : bucketsQ.isError || !bucketsQ.data ? (
          <div className="grid h-40 place-items-center text-center" role="alert">
            <div>
              <p className="text-sm text-muted-foreground">Couldn’t load the aging buckets.</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => bucketsQ.refetch()}
              >
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <DsoChart aging={bucketsQ.data.aging_paise} />
        )}
      </ReportCard>

      <ReportCard
        icon={ListChecks}
        title="Unpaid invoices"
        description="Every invoice with a balance, most days overdue first"
        actions={
          showExport ? (
            <ExportButton
              filename="aging-report"
              title="Unpaid invoices by age"
              rows={rows}
              columns={agingCsv}
              className="h-10 rounded-xl"
              loadRows={async () =>
                (await exportFn({ data: { property_id: propertyId } })).map((r) => ({ ...r }))
              }
            />
          ) : null
        }
      >
        <ReportTable
          bare
          isServerPaged
          rows={rows}
          columns={agingCols}
          isLoading={listQ.isLoading}
          isError={listQ.isError}
          onRetry={() => listQ.refetch()}
          rowKey={(r) => r.id}
          empty="No unpaid invoices — everything billed has been paid."
        />
        {total > AGING_PAGE_SIZE ? (
          <div className="mt-2 border-t border-border/60 pt-2">
            <PaginationBar
              page={page}
              pageSize={AGING_PAGE_SIZE}
              total={total}
              onPageChange={setPage}
            />
          </div>
        ) : null}
      </ReportCard>
    </div>
  );
}

const n = (v: number) => v.toLocaleString("en-IN");

export type { AgingInvoice };
