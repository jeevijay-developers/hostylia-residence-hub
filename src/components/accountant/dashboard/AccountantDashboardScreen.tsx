import { useId } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CalendarDays,
  CircleDollarSign,
  Clock,
  FileText,
  Hourglass,
  Wallet,
} from "lucide-react";

import { AccountantErrorState, AccountantScreen } from "@/components/accountant/ui";
import { IconTile, SectionTitle, softCardClasses } from "@/components/student/ui";
import { formatInr, formatInrCompact } from "@/lib/finance";
import { useAccountantPermissions, useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";
import { AccountantGreeting } from "./AccountantGreeting";
import { AccountantKpiTile } from "./AccountantKpiTile";
import { AccountantQuickAccess } from "./AccountantQuickAccess";
import { AgingSummaryPanel } from "./AgingSummaryPanel";
import { CollectionOverviewPanel } from "./CollectionOverviewPanel";
import { CollectionPerformancePanel } from "./CollectionPerformancePanel";
import {
  useAccountantCollectionsOverview,
  useAccountantReceivables,
  useAccountantRecentInvoices,
  useAccountantRecentPayments,
} from "./dashboard-queries";
import { RecentInvoicesPanel } from "./RecentInvoicesPanel";
import { RecentPaymentsPanel } from "./RecentPaymentsPanel";

const n = (v: number) => v.toLocaleString("en-IN");

/**
 * /accountant/dashboard — the accountant's home, modelled on the Warden Daily
 * Brief / student Home: greeting with today's date, the four collections KPIs
 * (same queries, figures and deep links as before), Quick access to the
 * permitted secondary modules (replaces the mobile hamburger sheet), then
 * collection performance (DSO + collection rate), the collection overview,
 * dues by age and the recent payments / invoices. No visible page title — the
 * top bar shows the brand on this screen; AccountantScreen renders the sr-only
 * h1. Every receivables figure is database-aggregated with the accountant's own
 * rights (see useAccountantReceivables); money is paise until formatInr.
 */
export function AccountantDashboardScreen() {
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const tenantId = role.data?.tenantId ?? null;
  // Same query (and cache entry) as useAccountantProperty, plus its error state.
  const propQ = useMyStaffProperty(userId, undefined, tenantId);
  const propertyId = propQ.data ?? null;
  const { can, isLoading: permsLoading } = useAccountantPermissions();
  const collectionsId = useId();
  const activityId = useId();

  const { allTimeQ, last90Q, bucketsQ } = useAccountantReceivables(propertyId);
  const collectionsQ = useAccountantCollectionsOverview(propertyId);
  const recentPaymentsQ = useAccountantRecentPayments(propertyId);
  const recentInvoicesQ = useAccountantRecentInvoices(propertyId);

  const scopeLoading = role.isLoading || (!!userId && propQ.isLoading);
  const scopeError = role.isError || propQ.isError;
  const hasNoProperty = !scopeLoading && !scopeError && !propertyId;

  const report = allTimeQ.data;
  // "Pending" = owed but not yet due; "Overdue" = past the due date, balance still owed.
  const overdueCount = report?.overdue_count ?? 0;
  const pendingCount = report ? Math.max(0, report.due_unpaid_count - report.overdue_count) : 0;
  const hasInvoices = (report?.eligible_invoice_count ?? 0) > 0;
  const collectionRatePct = report?.collection_rate_pct ?? 0;
  // DSO = what is owed now ÷ what was billed in the last 90 days × 90 days.
  const billed90 = last90Q.data?.billed_paise ?? 0;
  const dsoDays =
    report && last90Q.data && billed90 > 0
      ? Math.round((report.pending_paise / billed90) * 90)
      : null;

  const receivablesLoading = scopeLoading || allTimeQ.isLoading;
  const collectionsLoading = scopeLoading || collectionsQ.isLoading;

  // Deep links only to screens this accountant may open (UX only; RLS + each
  // route's StaffModuleGuard remain the real boundary). can() answers with its
  // defaults until the permissions row loads (invoices/payments true, reports
  // false), so offer no links until the role and that row are both resolved —
  // never a link that briefly leads to a 403.
  const permsReady = !role.isLoading && !!role.data && !permsLoading;
  const canOpenInvoices = permsReady && can("invoices_view");
  const canOpenPayments = permsReady && can("payments_view");
  const canOpenReports = permsReady && can("reports_view");

  const retryReceivables = () => void allTimeQ.refetch();
  const dsoProps = {
    dsoDays,
    isDsoLoading: receivablesLoading || last90Q.isLoading,
    // A failed background refetch keeps the last good figure on screen.
    isDsoError: last90Q.isError && !last90Q.data,
    isDsoRetrying: last90Q.isFetching,
    onDsoRetry: () => void last90Q.refetch(),
  };

  return (
    <AccountantScreen title="Dashboard" className="space-y-6">
      <AccountantGreeting />

      {scopeError || hasNoProperty ? (
        <>
          {scopeError ? (
            <AccountantErrorState
              title="Couldn't load your property"
              onRetry={() => {
                if (role.isError) void role.refetch();
                if (propQ.isError) void propQ.refetch();
              }}
              isRetrying={role.isFetching || propQ.isFetching}
            />
          ) : (
            <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
              <IconTile icon={Building2} tone="muted" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">No property assigned yet</p>
                <p className="text-sm text-muted-foreground">
                  Contact your Hostel Admin to get access to a property&apos;s finance data.
                </p>
              </div>
            </div>
          )}
          <AccountantQuickAccess />
        </>
      ) : (
        <>
          <section aria-label="Collections at a glance">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
              <AccountantKpiTile
                icon={CircleDollarSign}
                tone="info"
                label="Total Outstanding"
                value={formatInrCompact(report?.pending_paise ?? 0)}
                exactValue={formatInr(report?.pending_paise ?? 0)}
                caption="All unpaid"
                captionIcon={FileText}
                link={
                  canOpenInvoices
                    ? { to: "/accountant/invoices", search: { status: "OUTSTANDING" } }
                    : undefined
                }
                isLoading={receivablesLoading}
                isError={allTimeQ.isError}
                onRetry={retryReceivables}
              />
              <AccountantKpiTile
                icon={Wallet}
                tone="success"
                label="Today's Collection"
                value={formatInrCompact(collectionsQ.data?.today ?? 0)}
                exactValue={formatInr(collectionsQ.data?.today ?? 0)}
                caption={
                  collectionsQ.data
                    ? `${formatInrCompact(collectionsQ.data.month)} this month`
                    : "Received today"
                }
                captionIcon={CalendarDays}
                link={
                  canOpenPayments
                    ? { to: "/accountant/payments", search: { paidToday: "1" } }
                    : undefined
                }
                isLoading={collectionsLoading}
                isError={collectionsQ.isError}
                onRetry={() => void collectionsQ.refetch()}
              />
              <AccountantKpiTile
                icon={Clock}
                tone={pendingCount > 0 ? "warning" : "muted"}
                label="Pending Payments"
                value={n(pendingCount)}
                caption="Not yet due"
                captionIcon={Hourglass}
                link={
                  canOpenInvoices
                    ? { to: "/accountant/invoices", search: { status: "ISSUED" } }
                    : undefined
                }
                isLoading={receivablesLoading}
                isError={allTimeQ.isError}
                onRetry={retryReceivables}
              />
              <AccountantKpiTile
                icon={AlertCircle}
                tone={overdueCount > 0 ? "danger" : "muted"}
                label="Overdue Invoices"
                value={n(overdueCount)}
                caption="Past due date"
                captionIcon={AlertTriangle}
                link={
                  canOpenInvoices
                    ? { to: "/accountant/invoices", search: { status: "OVERDUE" } }
                    : undefined
                }
                isLoading={receivablesLoading}
                isError={allTimeQ.isError}
                onRetry={retryReceivables}
              />
            </div>
          </section>

          {/* Phones/tablets: right under the KPIs, where the hamburger's links used to be one tap away. */}
          <AccountantQuickAccess className="lg:hidden" />

          {allTimeQ.isError ? (
            <AccountantErrorState
              title="Couldn't load your receivables"
              description="Something went wrong while loading the invoice figures."
              onRetry={retryReceivables}
              isRetrying={allTimeQ.isFetching}
            />
          ) : !receivablesLoading && !hasInvoices ? (
            <div
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-3 px-6 py-10 text-center",
              )}
            >
              <IconTile icon={FileText} tone="muted" size="lg" shape="circle" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">No invoices yet</p>
                <p className="max-w-sm text-sm text-muted-foreground">
                  Once invoices are generated, they&apos;ll show up here for follow-up.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
              <div className="min-w-0 space-y-6 lg:col-span-2">
                {/* Phones/tablets: DSO + collection rate right after the KPIs. */}
                <CollectionPerformancePanel
                  className="lg:hidden"
                  {...dsoProps}
                  collectionRatePct={collectionRatePct}
                  isRateLoading={receivablesLoading}
                  canOpenReports={canOpenReports}
                />

                <section aria-labelledby={collectionsId} className="space-y-4">
                  <SectionTitle id={collectionsId} title="Collections & dues" />
                  <CollectionOverviewPanel
                    totals={collectionsQ.data}
                    isLoading={collectionsLoading}
                    isError={collectionsQ.isError}
                    isRetrying={collectionsQ.isFetching}
                    onRetry={() => void collectionsQ.refetch()}
                    canOpenPayments={canOpenPayments}
                  />
                  <AgingSummaryPanel
                    buckets={bucketsQ.data?.aging_paise}
                    isLoading={scopeLoading || bucketsQ.isLoading}
                    isError={bucketsQ.isError}
                    isRetrying={bucketsQ.isFetching}
                    onRetry={() => void bucketsQ.refetch()}
                    canOpenReports={canOpenReports}
                  />
                </section>

                <section aria-labelledby={activityId} className="space-y-4">
                  <SectionTitle id={activityId} title="Recent activity" />
                  <div className="grid gap-4 xl:grid-cols-2">
                    <RecentPaymentsPanel
                      rows={recentPaymentsQ.data ?? []}
                      isLoading={scopeLoading || recentPaymentsQ.isLoading}
                      isError={recentPaymentsQ.isError}
                      isRetrying={recentPaymentsQ.isFetching}
                      onRetry={() => void recentPaymentsQ.refetch()}
                      canOpenPayments={canOpenPayments}
                    />
                    <RecentInvoicesPanel
                      rows={recentInvoicesQ.data ?? []}
                      isLoading={scopeLoading || recentInvoicesQ.isLoading}
                      isError={recentInvoicesQ.isError}
                      isRetrying={recentInvoicesQ.isFetching}
                      onRetry={() => void recentInvoicesQ.refetch()}
                      canOpenInvoices={canOpenInvoices}
                    />
                  </div>
                </section>
              </div>

              <div className="hidden min-w-0 space-y-6 lg:block">
                <CollectionPerformancePanel
                  {...dsoProps}
                  collectionRatePct={collectionRatePct}
                  isRateLoading={receivablesLoading}
                  canOpenReports={canOpenReports}
                />
                {/* 1/3-width column: 2 columns until 2xl so labels never break mid-word
                    (sm:grid-cols-2 overrides the default sm:grid-cols-4). */}
                <AccountantQuickAccess gridClassName="grid-cols-2 sm:grid-cols-2 2xl:grid-cols-3" />
              </div>
            </div>
          )}

          {/* Receivables errored / no invoices: keep the desktop shortcuts reachable too. */}
          {allTimeQ.isError || (!receivablesLoading && !hasInvoices) ? (
            <AccountantQuickAccess className="hidden lg:block" />
          ) : null}
        </>
      )}
    </AccountantScreen>
  );
}
