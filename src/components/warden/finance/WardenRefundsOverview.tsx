import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CreditCard, Hourglass, RotateCw, Send, Undo2 } from "lucide-react";

import { FinanceKpiTile } from "@/components/hostel/finance/FinanceKpiTile";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { isoToIstInput } from "@/lib/ist";
import { cn } from "@/lib/utils";

// Same groupings the Finance landing's refund figures use (property-finance.ts).
const AWAITING_STATUSES = ["PENDING_VERIFICATION", "PENDING_APPROVAL"];
const APPROVED_STATUSES = ["APPROVED", "PROCESSING"];

interface RefundCounts {
  awaiting: number;
  approved: number;
  completedThisMonth: number;
  requestedThisMonth: number;
  monthLabel: string;
}

/** First instant of the current IST month (IST has no DST, so the +05:30 offset is exact). */
function istMonthStart(now = new Date()): Date {
  return new Date(`${isoToIstInput(now).slice(0, 7)}-01T00:00:00+05:30`);
}

/**
 * Four head-only counts (no rows downloaded) over the refunds RLS already lets this Warden read
 * for the property — the same rows Refund history lists. Keyed under ["refunds", …] so the
 * request form's own `invalidateQueries(["refunds"])` refreshes these figures too.
 */
function useWardenRefundCounts(propertyId: string) {
  return useQuery({
    queryKey: ["refunds", propertyId, "warden-desktop-counts"],
    queryFn: async (): Promise<RefundCounts> => {
      const start = istMonthStart();
      const since = start.toISOString();
      const base = () =>
        supabase
          .from("refunds")
          .select("id", { count: "exact", head: true })
          .eq("property_id", propertyId);
      const [awaiting, approved, completed, requested] = await Promise.all([
        base().in("status", AWAITING_STATUSES),
        base().in("status", APPROVED_STATUSES),
        base().eq("status", "COMPLETED").gte("completed_at", since),
        base().gte("initiated_at", since),
      ]);
      for (const r of [awaiting, approved, completed, requested]) {
        if (r.error) throw new Error("We couldn't load refund figures. Please try again.");
      }
      return {
        awaiting: awaiting.count ?? 0,
        approved: approved.count ?? 0,
        completedThisMonth: completed.count ?? 0,
        requestedThisMonth: requested.count ?? 0,
        monthLabel: start.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          timeZone: "Asia/Kolkata",
        }),
      };
    },
  });
}

const count = (n: number | undefined) => (n ?? 0).toLocaleString("en-IN");

/**
 * Desktop-only (lg+) top of /warden/refunds in the reference anatomy (Allocations / Attendance /
 * Complaints): a right-aligned actions row, then a KPI row. Mounted only at lg+ by the route (so
 * phones neither render nor fetch it). Read-only: nothing here approves, processes or submits a
 * refund — maker-checker stays exactly as before (the Warden only initiates; a Hostel Admin
 * approves).
 */
export function WardenRefundsOverview({
  propertyId,
  canViewPayments,
}: {
  propertyId: string;
  canViewPayments: boolean;
}) {
  const qc = useQueryClient();
  const q = useWardenRefundCounts(propertyId);
  const isRefreshing = q.isFetching && !q.isLoading;
  const kpiState = {
    isLoading: q.isLoading,
    isError: q.isError,
    onRetry: () => void q.refetch(),
  };
  const since = q.data ? `since ${q.data.monthLabel}` : "this month";

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 lg:justify-end">
        {canViewPayments ? (
          <Button asChild variant="outline" className="h-10 gap-2 rounded-xl">
            <Link to="/warden/payments">
              <CreditCard className="h-4 w-4" aria-hidden="true" />
              Payments
            </Link>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="h-10 gap-2 rounded-xl"
          disabled={q.isFetching}
          onClick={() => void qc.invalidateQueries({ queryKey: ["refunds", propertyId] })}
        >
          <RotateCw className={cn("h-4 w-4", isRefreshing && "animate-spin")} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      <section
        aria-label="Refund figures"
        className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4"
      >
        <FinanceKpiTile
          {...kpiState}
          icon={Hourglass}
          label="Awaiting approval"
          value={count(q.data?.awaiting)}
          caption="Waiting for a Hostel Admin to decide"
        />
        <FinanceKpiTile
          {...kpiState}
          icon={Undo2}
          label="Approved"
          value={count(q.data?.approved)}
          caption="Approved, not yet completed"
        />
        <FinanceKpiTile
          {...kpiState}
          icon={CircleCheck}
          label="Completed this month"
          value={count(q.data?.completedThisMonth)}
          caption={`Paid out ${since}`}
        />
        <FinanceKpiTile
          {...kpiState}
          icon={Send}
          label="Requested this month"
          value={count(q.data?.requestedThisMonth)}
          caption={`New requests ${since}`}
        />
      </section>
    </>
  );
}
