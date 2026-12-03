import { useState, type ReactNode } from "react";
import { CalendarClock, Coins, FileText, IndianRupee, Undo2, Users } from "lucide-react";

import { DeltaPill } from "@/components/dashboard/admin/DashboardStatCard";
import { CountPill, FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { lazyChart } from "@/components/charts/lazy-chart";
import { FinancePageHeader } from "@/components/hostel/finance/FinancePageHeader";
import { FinanceQuickActionsCard } from "@/components/hostel/finance/FinanceQuickActionsCard";
import { OutstandingDuesCard } from "@/components/hostel/finance/OutstandingDuesCard";
import { RecentTransactionsCard } from "@/components/hostel/finance/RecentTransactionsCard";
import { formatInr, formatInrCompact } from "@/lib/finance";
import {
  financeCreateInvoiceLink,
  financeReportsLink,
  type FinanceArea,
  type FinancePermissions,
} from "@/lib/finance-access";
import {
  fullDate,
  usePropertyCollections,
  usePropertyDuesSummary,
  usePropertyRefundsSummary,
  type FinanceRange,
} from "@/lib/property-finance";
import { cn } from "@/lib/utils";

// Charts load after the page renders (see lazyChart): the chart library stays out of this page's bundle.
const PaymentTrendCard = lazyChart(
  () => import("@/components/hostel/finance/FinanceCharts").then((m) => m.PaymentTrendCard),
  340,
);
const CollectionBreakdownCard = lazyChart(
  () => import("@/components/hostel/finance/FinanceCharts").then((m) => m.CollectionBreakdownCard),
  340,
);

function plural(n: number, word: string) {
  return `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
}

function ResidentsPill({ count }: { count: number }) {
  return (
    <CountPill icon={Users} tone={count > 0 ? "warning" : "muted"}>
      {plural(count, "resident")}
    </CountPill>
  );
}

// Literal class names (Tailwind can't see computed ones) for a KPI row of 1–4 tiles. A
// lone tile keeps the 4-column slot rather than stretching across the page.
const KPI_XL_COLS = ["", "xl:grid-cols-4", "xl:grid-cols-2", "xl:grid-cols-3", "xl:grid-cols-4"];

export interface FinanceWorkspaceProps {
  propertyId: string;
  /** App section it's rendered in: decides where finance / student links go. */
  area: FinanceArea;
  /** What the signed-in staff member may see and do (UI only; RLS and every action re-check). */
  permissions: FinancePermissions;
  /** Rendered above the KPIs, e.g. a title row with a property picker. */
  header?: ReactNode;
}

/**
 * The finance workspace for one property: collection / dues / refund KPIs,
 * the payment trend, this month's collections by fee plan, finance
 * shortcuts, recent transactions and outstanding dues. Shared by the
 * property Finance tab, /admin/finance and /warden/finance. Cards whose data
 * the caller cannot read are left out (never shown as ₹0). Collections only —
 * there is no expense data, so nothing here is presented as P&L.
 */
export function FinanceWorkspace({ propertyId, area, permissions, header }: FinanceWorkspaceProps) {
  const [range, setRange] = useState<FinanceRange>("this-month");
  const p = permissions;
  // Same tiles FinanceQuickActionsCard renders; the card is left out when it would be empty.
  const showActions =
    p.canRecordPayment ||
    (p.canCreateInvoice && financeCreateInvoiceLink(area) !== null) ||
    p.canViewRevenue ||
    p.canRequestRefund ||
    p.canViewFeePlans ||
    financeReportsLink(area) !== null;
  const showTransactions = p.canViewPayments || p.canViewRefunds;

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      {header}

      <FinanceKpiRow propertyId={propertyId} permissions={p} />

      <FinanceChartsRow
        propertyId={propertyId}
        area={area}
        permissions={p}
        range={range}
        onRangeChange={setRange}
        showActions={showActions}
      />

      {showTransactions || p.canViewDues ? (
        <div
          className={cn(
            "grid grid-cols-1 gap-4",
            showTransactions && p.canViewDues && "2xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]",
          )}
        >
          {showTransactions ? (
            <RecentTransactionsCard propertyId={propertyId} area={area} permissions={p} />
          ) : null}
          {p.canViewDues ? (
            <OutstandingDuesCard
              propertyId={propertyId}
              area={area}
              canOpenStudents={p.canOpenStudents}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Collections (MTD), Pending dues, Due this week and Refunds (MTD) — each only when readable. */
function FinanceKpiRow({
  propertyId,
  permissions: p,
}: {
  propertyId: string;
  permissions: FinancePermissions;
}) {
  const count =
    (p.canViewCollections ? 1 : 0) + (p.canViewDues ? 2 : 0) + (p.canViewRefunds ? 1 : 0);
  if (count === 0) return null;
  return (
    <div
      className={cn(
        // Two-up from the smallest phones (tiles stack their icon when narrow); a lone tile stays full-width there.
        "grid gap-3 sm:grid-cols-2 sm:gap-4",
        count === 1 ? "grid-cols-1" : "grid-cols-2",
        KPI_XL_COLS[count],
      )}
    >
      {p.canViewCollections ? <CollectionsKpi propertyId={propertyId} /> : null}
      {p.canViewDues ? <DuesKpis propertyId={propertyId} /> : null}
      {p.canViewRefunds ? <RefundsKpi propertyId={propertyId} /> : null}
    </div>
  );
}

function CollectionsKpi({ propertyId }: { propertyId: string }) {
  const mtdQ = usePropertyCollections(propertyId, "this-month");
  const mtd = mtdQ.data;
  return (
    <FinanceKpiTile
      icon={Coins}
      label="Collections (MTD)"
      value={formatInrCompact(mtd?.totalPaise ?? 0)}
      valueTitle={formatInr(mtd?.totalPaise ?? 0)}
      isLoading={mtdQ.isLoading}
      isError={mtdQ.isError}
      onRetry={() => mtdQ.refetch()}
      badge={
        mtd?.deltaPct != null ? (
          <DeltaPill
            delta={{
              value: mtd.deltaPct,
              label: `${mtd.deltaPct > 0 ? "+" : ""}${mtd.deltaPct}%`,
              description: "vs the same days last month",
            }}
          />
        ) : null
      }
      caption={
        mtd?.deltaPct != null
          ? `vs ${formatInrCompact(mtd.previousPaise)} by this day last month`
          : `${plural(mtd?.paymentCount ?? 0, "payment")} captured this month`
      }
    />
  );
}

function DuesKpis({ propertyId }: { propertyId: string }) {
  const duesQ = usePropertyDuesSummary(propertyId);
  const dues = duesQ.data;
  return (
    <>
      <FinanceKpiTile
        icon={FileText}
        label="Pending dues"
        value={formatInrCompact(dues?.pendingPaise ?? 0)}
        valueTitle={formatInr(dues?.pendingPaise ?? 0)}
        isLoading={duesQ.isLoading}
        isError={duesQ.isError}
        onRetry={() => duesQ.refetch()}
        badge={dues ? <ResidentsPill count={dues.pendingResidents} /> : null}
        caption={
          dues && dues.overduePaise > 0
            ? `${formatInrCompact(dues.overduePaise)} overdue · ${plural(dues.openInvoices, "open invoice")}`
            : `${plural(dues?.openInvoices ?? 0, "open invoice")}`
        }
      />
      <FinanceKpiTile
        icon={CalendarClock}
        label="Due this week"
        value={formatInrCompact(dues?.weekPaise ?? 0)}
        valueTitle={formatInr(dues?.weekPaise ?? 0)}
        isLoading={duesQ.isLoading}
        isError={duesQ.isError}
        onRetry={() => duesQ.refetch()}
        badge={dues ? <ResidentsPill count={dues.weekResidents} /> : null}
        caption={
          dues ? `Due today to ${fullDate(dues.weekEnd)} · overdue not included` : "Next 7 days"
        }
      />
    </>
  );
}

function RefundsKpi({ propertyId }: { propertyId: string }) {
  const refundsQ = usePropertyRefundsSummary(propertyId);
  const refunds = refundsQ.data;
  return (
    <FinanceKpiTile
      icon={Undo2}
      label="Refunds (MTD)"
      value={formatInrCompact(refunds?.paise ?? 0)}
      valueTitle={formatInr(refunds?.paise ?? 0)}
      isLoading={refundsQ.isLoading}
      isError={refundsQ.isError}
      onRetry={() => refundsQ.refetch()}
      badge={
        refunds ? (
          <CountPill icon={FileText}>{plural(refunds.requests, "request")}</CountPill>
        ) : null
      }
      caption={
        refunds && refunds.requests > 0
          ? `${refunds.completed} completed · ${refunds.awaitingApproval} awaiting approval`
          : "No refund requests this month"
      }
    />
  );
}

/** Payment trend, collections by fee plan and quick actions — each only when usable. */
function FinanceChartsRow({
  propertyId,
  area,
  permissions: p,
  range,
  onRangeChange,
  showActions,
}: {
  propertyId: string;
  area: FinanceArea;
  permissions: FinancePermissions;
  range: FinanceRange;
  onRangeChange: (range: FinanceRange) => void;
  showActions: boolean;
}) {
  const showTrend = p.canViewCollections;
  const showBreakdown = p.canViewCollectionBreakdown;
  const all = showTrend && showBreakdown && showActions;
  const cards = [showTrend, showBreakdown, showActions].filter(Boolean).length;
  if (cards === 0) return null;
  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-4",
        all
          ? "md:grid-cols-2 2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.85fr)]"
          : cards === 2 && "md:grid-cols-2 2xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.85fr)]",
      )}
    >
      {showTrend ? (
        <div className={cn(all && "md:col-span-2 2xl:col-span-1")}>
          <TrendCard propertyId={propertyId} range={range} onRangeChange={onRangeChange} />
        </div>
      ) : null}
      {showBreakdown ? <BreakdownCard propertyId={propertyId} /> : null}
      {showActions ? (
        <FinanceQuickActionsCard propertyId={propertyId} area={area} permissions={p} />
      ) : null}
    </div>
  );
}

function TrendCard({
  propertyId,
  range,
  onRangeChange,
}: {
  propertyId: string;
  range: FinanceRange;
  onRangeChange: (range: FinanceRange) => void;
}) {
  const trendQ = usePropertyCollections(propertyId, range);
  return (
    <PaymentTrendCard
      range={range}
      onRangeChange={onRangeChange}
      data={trendQ.data}
      isLoading={trendQ.isLoading}
      isError={trendQ.isError}
      onRetry={() => trendQ.refetch()}
    />
  );
}

function BreakdownCard({ propertyId }: { propertyId: string }) {
  const mtdQ = usePropertyCollections(propertyId, "this-month");
  const mtd = mtdQ.data;
  return (
    <CollectionBreakdownCard
      breakdown={mtd?.breakdown}
      totalPaise={mtd?.totalPaise ?? 0}
      isLoading={mtdQ.isLoading}
      isError={mtdQ.isError}
      onRetry={() => mtdQ.refetch()}
    />
  );
}

/** Title row for the Finance landing pages (same size as every other module's header). */
export function FinanceWorkspaceHeader({ extra }: { extra?: ReactNode }) {
  return (
    <FinancePageHeader
      icon={IndianRupee}
      title="Finance"
      description="Collections, dues, refunds and recent transactions"
      actions={extra}
    />
  );
}
