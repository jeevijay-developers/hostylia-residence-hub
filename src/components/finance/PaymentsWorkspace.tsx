import { useState } from "react";
import { CalendarRange, Coins, FileText, Plus, Receipt, Wallet } from "lucide-react";

import { PaymentHistoryPanel } from "@/components/finance/PaymentHistoryPanel";
import { RecordPropertyPaymentDialog } from "@/components/finance/RecordPropertyPaymentDialog";
import { DeltaPill } from "@/components/dashboard/admin/DashboardStatCard";
import { CountPill, FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { FinancePageHeader } from "@/components/hostel/finance/FinancePageHeader";
import { Button } from "@/components/ui/button";
import { formatInr, formatInrCompact } from "@/lib/finance";
import { usePropertyCollections, usePropertyDuesSummary } from "@/lib/property-finance";
import { cn } from "@/lib/utils";

function plural(n: number, word: string) {
  return `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * The Payments page, shared by Admin, Warden and Accountant: collection KPIs,
 * the full payment history and the Record payment dialog (when allowed).
 * Payments are never edited (money rules) — there is no edit form, only the
 * record form, whose fields match the history table's columns.
 */
export function PaymentsWorkspace({
  propertyId,
  canRecord,
  canViewDues,
  onlyCapturedToday,
  onClearToday,
  filtersInSheet = false,
}: {
  propertyId: string;
  /** record_manual_payment: can_create_payments (+ invoices_view to list open invoices). */
  canRecord: boolean;
  /** Outstanding KPI (invoices_view). Hidden rather than shown as ₹0 when not readable. */
  canViewDues: boolean;
  onlyCapturedToday?: boolean;
  onClearToday?: () => void;
  /** Phones: payment-history status / method / sort in a bottom sheet (see PaymentHistoryPanel). */
  filtersInSheet?: boolean;
}) {
  const [recordOpen, setRecordOpen] = useState(false);

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <FinancePageHeader
        icon={Wallet}
        title="Payments"
        description="Record offline payments and review everything received"
        actions={
          canRecord ? (
            <Button
              className="h-10 gap-2 rounded-xl px-4 font-semibold"
              onClick={() => setRecordOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Record payment
            </Button>
          ) : null
        }
      />

      <PaymentKpis propertyId={propertyId} canViewDues={canViewDues} />

      <PaymentHistoryPanel
        propertyId={propertyId}
        onlyCapturedToday={onlyCapturedToday}
        onClearToday={onClearToday}
        filtersInSheet={filtersInSheet}
      />

      {canRecord ? (
        <RecordPropertyPaymentDialog
          open={recordOpen}
          onOpenChange={setRecordOpen}
          propertyId={propertyId}
        />
      ) : null}
    </div>
  );
}

function PaymentKpis({ propertyId, canViewDues }: { propertyId: string; canViewDues: boolean }) {
  const mtdQ = usePropertyCollections(propertyId, "this-month");
  const lastQ = usePropertyCollections(propertyId, "last-month");
  const mtd = mtdQ.data;
  const avg = mtd && mtd.paymentCount > 0 ? Math.round(mtd.totalPaise / mtd.paymentCount) : 0;

  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 sm:gap-4",
        canViewDues ? "xl:grid-cols-4" : "xl:grid-cols-3",
      )}
    >
      <FinanceKpiTile
        icon={Coins}
        label="Collected (MTD)"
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
            : "Successful payments this month"
        }
      />
      <FinanceKpiTile
        icon={Receipt}
        label="Payments (MTD)"
        value={(mtd?.paymentCount ?? 0).toLocaleString("en-IN")}
        isLoading={mtdQ.isLoading}
        isError={mtdQ.isError}
        onRetry={() => mtdQ.refetch()}
        caption={
          mtd && mtd.paymentCount > 0
            ? `Average ${formatInr(avg)} per payment`
            : "No payments captured this month yet"
        }
      />
      <FinanceKpiTile
        icon={CalendarRange}
        label="Collected last month"
        value={formatInrCompact(lastQ.data?.totalPaise ?? 0)}
        valueTitle={formatInr(lastQ.data?.totalPaise ?? 0)}
        isLoading={lastQ.isLoading}
        isError={lastQ.isError}
        onRetry={() => lastQ.refetch()}
        caption={plural(lastQ.data?.paymentCount ?? 0, "payment")}
      />
      {canViewDues ? <OutstandingKpi propertyId={propertyId} /> : null}
    </div>
  );
}

function OutstandingKpi({ propertyId }: { propertyId: string }) {
  const duesQ = usePropertyDuesSummary(propertyId);
  const d = duesQ.data;
  return (
    <FinanceKpiTile
      icon={FileText}
      label="Still to collect"
      value={formatInrCompact(d?.pendingPaise ?? 0)}
      valueTitle={formatInr(d?.pendingPaise ?? 0)}
      isLoading={duesQ.isLoading}
      isError={duesQ.isError}
      onRetry={() => duesQ.refetch()}
      badge={
        d ? (
          <CountPill icon={FileText} tone={d.openInvoices > 0 ? "warning" : "muted"}>
            {plural(d.openInvoices, "invoice")}
          </CountPill>
        ) : null
      }
      caption={
        d && d.overduePaise > 0
          ? `${formatInrCompact(d.overduePaise)} of it overdue`
          : "Balance on open invoices"
      }
    />
  );
}
