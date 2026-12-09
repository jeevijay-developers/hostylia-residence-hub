import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CalendarDays,
  Coins,
  FileText,
  Hourglass,
  Percent,
  Undo2,
  Wallet,
} from "lucide-react";

import { RefundApprovalList } from "@/components/finance/RefundApprovalList";
import { RefundHistoryPanel } from "@/components/finance/RefundHistoryPanel";
import { CountPill, FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { FinanceCardTitle, FinancePageHeader } from "@/components/hostel/finance/FinancePageHeader";
import { CollectionOverviewChart } from "@/components/reports/charts";
import { DateRangeFilter, type DateRangePreset } from "@/components/reports/DateRangeFilter";
import { ExportButton } from "@/components/reports/ExportButton";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CsvColumn } from "@/lib/csv";
import { formatInr, formatInrCompact } from "@/lib/finance";
import { getCollectionSeries } from "@/lib/finance.functions";
import { sharePct } from "@/lib/property-finance";
import {
  currentMonthRange,
  formatRange,
  lastMonthRange,
  thisWeekRange,
  thisYearRange,
  todayRange,
  type DateRange,
} from "@/lib/report-range";
import { getAgingBuckets, getCollectionReport } from "@/lib/reports.functions";
import { cn } from "@/lib/utils";

const FINANCE_PRESETS: DateRangePreset[] = [
  { label: "Today", range: todayRange() },
  { label: "This week", range: thisWeekRange() },
  { label: "This month", range: currentMonthRange() },
  { label: "Last month", range: lastMonthRange() },
  { label: "This year", range: thisYearRange() },
];

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function dayLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTH_ABBR[m - 1] ?? ""}`;
}

function monthLabel(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return `${MONTH_ABBR[m - 1] ?? ""} ${y}`;
}

/** Inclusive calendar-day span of a "YYYY-MM-DD" range (matches fn_collection_series' own limit). */
function daySpan(range: DateRange): number {
  const [fy, fm, fd] = range.from.split("-").map(Number);
  const [ty, tm, td] = range.to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

/** 78.5 -> "78.5%", 100 -> "100%". */
function pct(value: number): string {
  return `${Number(value.toFixed(2))}%`;
}

function plural(n: number, word: string) {
  return `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
}

type ExportRow = Record<"metric" | "value", string>;
const exportColumns: CsvColumn<ExportRow>[] = [
  { key: "metric", label: "Metric" },
  { key: "value", label: "Value" },
];

/**
 * Revenue & Collections page (NOT a P&L — v1 has no expense data, DB-Schema.md §50).
 * Figures come from fn_collection_report / fn_collection_series, which net completed
 * refunds out of what was received — the same source as Admin Reports > DSO & aging,
 * so the two never disagree. Period KPIs are scoped to the selected period's invoice
 * cohort (by issue date); the aging breakdown is all-time, since "days overdue"
 * describes today's state. Admin also gets refund approvals and refund processing.
 */
export function RevenueWorkspace({
  propertyId,
  showExport = true,
  showRefunds = false,
}: {
  propertyId: string;
  showExport?: boolean;
  /** Refund approvals (Hostel Admin maker-checker) and refund history with processing. */
  showRefunds?: boolean;
}) {
  const [range, setRange] = useState<DateRange>(() => currentMonthRange());

  const collectionFn = useServerFn(getCollectionReport);
  const bucketsFn = useServerFn(getAgingBuckets);
  const seriesFn = useServerFn(getCollectionSeries);

  const collectionQ = useQuery({
    queryKey: ["finance-overview-collection", propertyId, range.from, range.to],
    queryFn: () =>
      collectionFn({ data: { property_id: propertyId, from: range.from, to: range.to } }),
  });
  const bucketsQ = useQuery({
    queryKey: ["finance-overview-aging-buckets", propertyId],
    queryFn: () => bucketsFn({ data: { property_id: propertyId } }),
  });

  const dailyEnabled = daySpan(range) <= 366;
  const dailyQ = useQuery({
    queryKey: ["finance-overview-series-daily", propertyId, range.from, range.to],
    enabled: dailyEnabled,
    queryFn: () =>
      seriesFn({
        data: { property_id: propertyId, from: range.from, to: range.to, granularity: "day" },
      }),
  });
  const monthlyQ = useQuery({
    queryKey: ["finance-overview-series-monthly", propertyId, range.from, range.to],
    queryFn: () =>
      seriesFn({
        data: { property_id: propertyId, from: range.from, to: range.to, granularity: "month" },
      }),
  });

  const d = collectionQ.data;
  const aging = bucketsQ.data?.aging_paise;

  const exportRows: ExportRow[] = d
    ? [
        { metric: "Period", value: formatRange(range) },
        { metric: "Total invoiced", value: formatInr(d.billed_paise) },
        { metric: "Payments received", value: formatInr(d.received_paise) },
        { metric: "Refunded (completed)", value: formatInr(d.refunded_paise) },
        { metric: "Collected (net)", value: formatInr(d.collected_paise) },
        { metric: "Collection rate", value: pct(d.collection_rate_pct) },
        { metric: "Outstanding", value: formatInr(d.pending_paise) },
        { metric: "Invoices with a balance", value: String(d.due_unpaid_count) },
        { metric: "Overdue", value: formatInr(d.overdue_balance_paise) },
        { metric: "Aging — current", value: formatInr(aging?.current ?? 0) },
        { metric: "Aging — 0-30 days", value: formatInr(aging?.["0-30"] ?? 0) },
        { metric: "Aging — 31-60 days", value: formatInr(aging?.["31-60"] ?? 0) },
        { metric: "Aging — 60+ days", value: formatInr(aging?.["60+"] ?? 0) },
      ]
    : [];

  const kpi = {
    isLoading: collectionQ.isLoading,
    isError: collectionQ.isError,
    onRetry: () => collectionQ.refetch(),
  };

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <FinancePageHeader
        icon={BarChart3}
        title="Revenue & Collections"
        description="What was billed, collected and is still owed — collections only, not a P&L"
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} presets={FINANCE_PRESETS} />
            {showExport ? (
              <ExportButton
                filename="revenue-collections-summary"
                title="Revenue & Collections Summary"
                rows={exportRows}
                columns={exportColumns}
                disabled={collectionQ.isLoading || collectionQ.isError}
                className="h-10 rounded-xl"
              />
            ) : null}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
        <FinanceKpiTile
          {...kpi}
          icon={FileText}
          label="Total invoiced"
          value={formatInrCompact(d?.billed_paise ?? 0)}
          valueTitle={formatInr(d?.billed_paise ?? 0)}
          caption={`Invoices issued ${formatRange(range)}`}
        />
        <FinanceKpiTile
          {...kpi}
          icon={Coins}
          label="Collected (net)"
          value={formatInrCompact(d?.collected_paise ?? 0)}
          valueTitle={formatInr(d?.collected_paise ?? 0)}
          caption={
            d
              ? `${formatInrCompact(d.received_paise)} received − ${formatInrCompact(d.refunded_paise)} refunded`
              : "Received minus completed refunds"
          }
        />
        <FinanceKpiTile
          {...kpi}
          icon={Percent}
          label="Collection rate"
          value={pct(d?.collection_rate_pct ?? 0)}
          caption="Share of the invoiced amount collected"
        />
        <FinanceKpiTile
          {...kpi}
          icon={Wallet}
          label="Outstanding"
          value={formatInrCompact(d?.pending_paise ?? 0)}
          valueTitle={formatInr(d?.pending_paise ?? 0)}
          badge={
            d ? (
              <CountPill icon={FileText} tone={d.due_unpaid_count > 0 ? "warning" : "muted"}>
                {plural(d.due_unpaid_count, "invoice")}
              </CountPill>
            ) : null
          }
          caption="Billed in this period and not yet collected"
        />
        <FinanceKpiTile
          {...kpi}
          icon={AlertTriangle}
          label="Overdue"
          value={formatInrCompact(d?.overdue_balance_paise ?? 0)}
          valueTitle={formatInr(d?.overdue_balance_paise ?? 0)}
          caption={
            d && d.due_unpaid_count > 0
              ? `${pct(d.overdue_pct)} of ${plural(d.due_unpaid_count, "unpaid invoice")}`
              : "No unpaid invoices in this period"
          }
        />
        <FinanceKpiTile
          {...kpi}
          icon={Undo2}
          label="Refunded"
          value={formatInrCompact(d?.refunded_paise ?? 0)}
          valueTitle={formatInr(d?.refunded_paise ?? 0)}
          caption="Completed refunds in this period"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard
          icon={CalendarDays}
          title="Daily collections"
          isLoading={dailyEnabled && dailyQ.isLoading}
          isError={dailyEnabled && dailyQ.isError}
          onRetry={() => dailyQ.refetch()}
          note={
            dailyEnabled ? null : "Pick a range of 366 days or less to see the daily breakdown."
          }
          data={(dailyQ.data ?? []).map((r) => ({
            period: dayLabel(r.period),
            amount_paise: r.collected_paise,
          }))}
        />
        <ChartCard
          icon={BarChart3}
          title="Monthly collections"
          isLoading={monthlyQ.isLoading}
          isError={monthlyQ.isError}
          onRetry={() => monthlyQ.refetch()}
          data={(monthlyQ.data ?? []).map((r) => ({
            period: monthLabel(r.period),
            amount_paise: r.collected_paise,
          }))}
        />
      </div>

      <div
        className={cn(
          "grid grid-cols-1 gap-4",
          showRefunds && "2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]",
        )}
      >
        <AgingCard
          aging={aging}
          isLoading={bucketsQ.isLoading}
          isError={bucketsQ.isError}
          onRetry={() => bucketsQ.refetch()}
        />
        {showRefunds ? <RefundApprovalList propertyId={propertyId} /> : null}
      </div>

      {showRefunds ? <RefundHistoryPanel propertyId={propertyId} canProcess /> : null}
    </div>
  );
}

function ChartCard({
  icon,
  title,
  isLoading,
  isError,
  onRetry,
  note,
  data,
}: {
  icon: typeof BarChart3;
  title: string;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  note?: string | null;
  data: Array<{ period: string; amount_paise: number }>;
}) {
  return (
    <Card className="rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-2">
        <FinanceCardTitle icon={icon} title={title} description="Net of completed refunds" />
      </CardHeader>
      <CardContent>
        {note ? (
          <p className="grid h-64 place-items-center text-center text-sm text-muted-foreground">
            {note}
          </p>
        ) : isLoading ? (
          <Skeleton className="h-64 w-full rounded-xl" />
        ) : isError ? (
          <div className="grid h-64 place-items-center text-center" role="alert">
            <div>
              <p className="text-sm text-muted-foreground">Couldn't load this chart.</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
                Try again
              </Button>
            </div>
          </div>
        ) : (
          <CollectionOverviewChart data={data} />
        )}
      </CardContent>
    </Card>
  );
}

const AGING_BUCKETS = [
  {
    key: "current",
    label: "Not yet due",
    icon: CalendarClock,
    bar: "bg-success",
    tone: "bg-success/10 text-success",
  },
  {
    key: "0-30",
    label: "1–30 days overdue",
    icon: Hourglass,
    bar: "bg-info",
    tone: "bg-info/10 text-info",
  },
  {
    key: "31-60",
    label: "31–60 days overdue",
    icon: Hourglass,
    bar: "bg-warning",
    tone: "bg-warning/10 text-warning",
  },
  {
    key: "60+",
    label: "60+ days overdue",
    icon: AlertTriangle,
    bar: "bg-destructive",
    tone: "bg-destructive/10 text-destructive",
  },
] as const;

/** Outstanding balance by days overdue — all unpaid invoices, whatever their issue date. */
function AgingCard({
  aging,
  isLoading,
  isError,
  onRetry,
}: {
  aging: Record<string, number> | undefined;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}) {
  const total = AGING_BUCKETS.reduce((s, b) => s + (aging?.[b.key] ?? 0), 0);
  return (
    <Card className="rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-3">
        <FinanceCardTitle
          icon={Hourglass}
          title="Aging"
          description="All unpaid balances by days overdue (not limited to the period above)"
        />
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : isError || !aging ? (
          <div className="py-8 text-center" role="alert">
            <p className="text-sm text-muted-foreground">Couldn't load the aging breakdown.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <span className="text-sm text-muted-foreground">Total outstanding</span>
              <span
                className="font-display text-2xl font-semibold tabular-nums text-foreground"
                title={formatInr(total)}
              >
                {formatInrCompact(total)}
              </span>
            </div>
            <ul className="space-y-3">
              {AGING_BUCKETS.map((b) => {
                const value = aging[b.key] ?? 0;
                const Icon = b.icon;
                return (
                  <li key={b.key} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn(
                            "grid h-8 w-8 shrink-0 place-items-center rounded-lg",
                            b.tone,
                          )}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <span className="truncate text-sm font-medium text-foreground">
                          {b.label}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm">
                        <span className="font-semibold tabular-nums text-foreground">
                          {formatInr(value)}
                        </span>
                        <span className="ml-2 text-xs tabular-nums text-muted-foreground">
                          {sharePct(value, total)}
                        </span>
                      </span>
                    </div>
                    <div
                      className="h-1.5 overflow-hidden rounded-full bg-muted dark:bg-border"
                      aria-hidden="true"
                    >
                      <div
                        className={cn("h-full rounded-full", b.bar)}
                        style={{ width: total > 0 ? `${(value / total) * 100}%` : "0%" }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}
