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
import { Card } from "@/components/ui/card";
import { BriefKpiTile, type BriefKpiTileProps } from "@/components/warden/brief/BriefKpiTile";
import { useIsDesktopBrief } from "@/components/warden/brief/useIsDesktopBrief";
import { formatInr, formatInrCompact } from "@/lib/finance";
import { useAccountantPermissions, useMyStaffProperty } from "@/lib/staff-scope";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";
import { AccountantGreeting } from "./AccountantGreeting";
import { AccountantKpiTile, type AccountantKpiTileProps } from "./AccountantKpiTile";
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
 *
 * Desktop (lg+) renders the same anatomy as the Warden Daily Brief / Admin
 * dashboard instead: full shell width, an inline greeting row, a KPI row of
 * reference tiles (BriefKpiTile), then shadcn-Card panels in a main column
 * beside a 400px side column from 2xl — one 16px gap everywhere. Phones /
 * tablets keep the student-kit layout. Both trees read the same queries, and
 * only one is mounted (useIsDesktopBrief), so nothing fetches twice.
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
  const isDesktop = useIsDesktopBrief();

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

  // The four KPIs (same queries, figures, deep links and loading/error rules on every
  // layout): phones render AccountantKpiTile, desktop renders BriefKpiTile.
  const kpis: AccountantKpiTileProps[] = [
    {
      icon: CircleDollarSign,
      tone: "info",
      label: "Total Outstanding",
      value: formatInrCompact(report?.pending_paise ?? 0),
      exactValue: formatInr(report?.pending_paise ?? 0),
      caption: "All unpaid",
      captionIcon: FileText,
      link: canOpenInvoices
        ? { to: "/accountant/invoices", search: { status: "OUTSTANDING" } }
        : undefined,
      isLoading: receivablesLoading,
      isError: allTimeQ.isError,
      onRetry: retryReceivables,
    },
    {
      icon: Wallet,
      tone: "success",
      label: "Today's Collection",
      value: formatInrCompact(collectionsQ.data?.today ?? 0),
      exactValue: formatInr(collectionsQ.data?.today ?? 0),
      caption: collectionsQ.data
        ? `${formatInrCompact(collectionsQ.data.month)} this month`
        : "Received today",
      captionIcon: CalendarDays,
      link: canOpenPayments
        ? { to: "/accountant/payments", search: { paidToday: "1" } }
        : undefined,
      isLoading: collectionsLoading,
      isError: collectionsQ.isError,
      onRetry: () => void collectionsQ.refetch(),
    },
    {
      icon: Clock,
      tone: pendingCount > 0 ? "warning" : "muted",
      label: "Pending Payments",
      value: n(pendingCount),
      caption: "Not yet due",
      captionIcon: Hourglass,
      link: canOpenInvoices
        ? { to: "/accountant/invoices", search: { status: "ISSUED" } }
        : undefined,
      isLoading: receivablesLoading,
      isError: allTimeQ.isError,
      onRetry: retryReceivables,
    },
    {
      icon: AlertCircle,
      tone: overdueCount > 0 ? "danger" : "muted",
      label: "Overdue Invoices",
      value: n(overdueCount),
      caption: "Past due date",
      captionIcon: AlertTriangle,
      link: canOpenInvoices
        ? { to: "/accountant/invoices", search: { status: "OVERDUE" } }
        : undefined,
      isLoading: receivablesLoading,
      isError: allTimeQ.isError,
      onRetry: retryReceivables,
    },
  ];

  const scopeErrorState = (
    <AccountantErrorState
      title="Couldn't load your property"
      onRetry={() => {
        if (role.isError) void role.refetch();
        if (propQ.isError) void propQ.refetch();
      }}
      isRetrying={role.isFetching || propQ.isFetching}
    />
  );
  const receivablesErrorState = (
    <AccountantErrorState
      title="Couldn't load your receivables"
      description="Something went wrong while loading the invoice figures."
      onRetry={retryReceivables}
      isRetrying={allTimeQ.isFetching}
    />
  );
  const noInvoicesBody = (
    <>
      <IconTile icon={FileText} tone="muted" size="lg" shape="circle" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">No invoices yet</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Once invoices are generated, they&apos;ll show up here for follow-up.
        </p>
      </div>
    </>
  );
  const noPropertyText = "Contact your Hostel Admin to get access to a property's finance data.";

  const performancePanel = (variant: "soft" | "card", className?: string) => (
    <CollectionPerformancePanel
      variant={variant}
      className={className}
      {...dsoProps}
      collectionRatePct={collectionRatePct}
      isRateLoading={receivablesLoading}
      canOpenReports={canOpenReports}
    />
  );
  const overviewPanel = (variant: "soft" | "card") => (
    <CollectionOverviewPanel
      variant={variant}
      totals={collectionsQ.data}
      isLoading={collectionsLoading}
      isError={collectionsQ.isError}
      isRetrying={collectionsQ.isFetching}
      onRetry={() => void collectionsQ.refetch()}
      canOpenPayments={canOpenPayments}
    />
  );
  const agingPanel = (variant: "soft" | "card") => (
    <AgingSummaryPanel
      variant={variant}
      buckets={bucketsQ.data?.aging_paise}
      isLoading={scopeLoading || bucketsQ.isLoading}
      isError={bucketsQ.isError}
      isRetrying={bucketsQ.isFetching}
      onRetry={() => void bucketsQ.refetch()}
      canOpenReports={canOpenReports}
    />
  );
  const paymentsPanel = (variant: "soft" | "card") => (
    <RecentPaymentsPanel
      variant={variant}
      rows={recentPaymentsQ.data ?? []}
      isLoading={scopeLoading || recentPaymentsQ.isLoading}
      isError={recentPaymentsQ.isError}
      isRetrying={recentPaymentsQ.isFetching}
      onRetry={() => void recentPaymentsQ.refetch()}
      canOpenPayments={canOpenPayments}
    />
  );
  const invoicesPanel = (variant: "soft" | "card") => (
    <RecentInvoicesPanel
      variant={variant}
      rows={recentInvoicesQ.data ?? []}
      isLoading={scopeLoading || recentInvoicesQ.isLoading}
      isError={recentInvoicesQ.isError}
      isRetrying={recentInvoicesQ.isFetching}
      onRetry={() => void recentInvoicesQ.refetch()}
      canOpenInvoices={canOpenInvoices}
    />
  );

  // Desktop (lg+): the Warden Daily Brief / Admin dashboard anatomy — full shell width, an
  // inline greeting row, the KPI row, then Cards in a main column (collections + dues, then
  // recent activity, two-up from xl) beside a 400px side column from 2xl (performance + quick
  // access; below the main column, two-up, under 2xl). One 16px gap between every card.
  if (isDesktop) {
    return (
      <AccountantScreen title="Dashboard" width="wide">
        <AccountantGreeting variant="inline" />

        {scopeError || hasNoProperty ? (
          <>
            {scopeError ? (
              scopeErrorState
            ) : (
              <Card className="flex items-center gap-3.5 rounded-2xl border-border/80 p-4 shadow-card-ambient">
                <span
                  aria-hidden="true"
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"
                >
                  <Building2 className="h-6 w-6" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">No property assigned yet</p>
                  <p className="text-sm text-muted-foreground">{noPropertyText}</p>
                </div>
              </Card>
            )}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
              <AccountantQuickAccess variant="card" />
            </div>
          </>
        ) : (
          <>
            {/* Sized by the content width (not the viewport): 2-up, then all four in one row. */}
            <section aria-label="Collections at a glance" className="@container">
              <div className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2 @[30rem]:gap-4 @[58rem]:grid-cols-4">
                {kpis.map((k) => (
                  <BriefKpiTile key={k.label} {...toBriefKpi(k)} />
                ))}
              </div>
            </section>

            {allTimeQ.isError || (!receivablesLoading && !hasInvoices) ? (
              <>
                {allTimeQ.isError ? (
                  receivablesErrorState
                ) : (
                  <Card className="flex flex-col items-center gap-3 rounded-2xl border-border/80 px-6 py-10 text-center shadow-card-ambient">
                    {noInvoicesBody}
                  </Card>
                )}
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 xl:items-start">
                  <AccountantQuickAccess variant="card" />
                </div>
              </>
            ) : (
              // Same frame as the Warden Daily Brief: main column first (DOM = visual order),
              // side column below it, then the right-hand 400px column from 2xl.
              <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_400px]">
                <div className="flex min-w-0 flex-col gap-4">
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {overviewPanel("card")}
                    {agingPanel("card")}
                  </div>
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {paymentsPanel("card")}
                    {invoicesPanel("card")}
                  </div>
                </div>
                <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-1 2xl:self-start">
                  {/* Spans the row when Quick access has nothing to show (renders null). */}
                  {performancePanel("card", "h-full md:only:col-span-2 2xl:only:col-span-1")}
                  <AccountantQuickAccess variant="card" />
                </div>
              </div>
            )}
          </>
        )}
      </AccountantScreen>
    );
  }

  // Phones / tablets (below lg): the student-kit layout, one column.
  return (
    <AccountantScreen title="Dashboard" className="space-y-6">
      <AccountantGreeting />

      {scopeError || hasNoProperty ? (
        <>
          {scopeError ? (
            scopeErrorState
          ) : (
            <div className={cn(softCardClasses, "flex items-center gap-3 p-4")}>
              <IconTile icon={Building2} tone="muted" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">No property assigned yet</p>
                <p className="text-sm text-muted-foreground">{noPropertyText}</p>
              </div>
            </div>
          )}
          <AccountantQuickAccess />
        </>
      ) : (
        <>
          <section aria-label="Collections at a glance">
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {kpis.map((k) => (
                <AccountantKpiTile key={k.label} {...k} />
              ))}
            </div>
          </section>

          {/* Right under the KPIs, where the hamburger's links used to be one tap away. */}
          <AccountantQuickAccess />

          {allTimeQ.isError ? (
            receivablesErrorState
          ) : !receivablesLoading && !hasInvoices ? (
            <div
              className={cn(
                softCardClasses,
                "flex flex-col items-center gap-3 px-6 py-10 text-center",
              )}
            >
              {noInvoicesBody}
            </div>
          ) : (
            <>
              {/* DSO + collection rate right after the KPIs. */}
              {performancePanel("soft")}

              <section aria-labelledby={collectionsId} className="space-y-4">
                <SectionTitle id={collectionsId} title="Collections & dues" />
                {overviewPanel("soft")}
                {agingPanel("soft")}
              </section>

              <section aria-labelledby={activityId} className="space-y-4">
                <SectionTitle id={activityId} title="Recent activity" />
                {paymentsPanel("soft")}
                {invoicesPanel("soft")}
              </section>
            </>
          )}
        </>
      )}
    </AccountantScreen>
  );
}

/** The phone KPI props as the desktop tile's (the caption chip icon is phone-only). */
function toBriefKpi(k: AccountantKpiTileProps): BriefKpiTileProps {
  return {
    icon: k.icon,
    tone: k.tone,
    label: k.label,
    value: k.value,
    exactValue: k.exactValue,
    caption: k.caption,
    link: k.link,
    isLoading: k.isLoading,
    isError: k.isError,
    onRetry: k.onRetry,
  };
}
