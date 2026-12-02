import { PropertyHero, PropertyTabs } from "@/components/hostel/overview/PropertyHero";
import type { OverviewProperty } from "@/components/hostel/overview/PropertyOverview";
import { FinanceWorkspace } from "@/components/hostel/finance/FinanceWorkspace";
import { ADMIN_FINANCE_PERMISSIONS } from "@/lib/finance-access";
import { usePropertyOverviewStats } from "@/lib/property-overview";

/**
 * A property's Finance tab: the property header and tabs over the shared
 * finance workspace (KPIs, payment trend, collections by fee plan, quick
 * actions, recent transactions, outstanding dues). Collections only — there
 * is no expense data, so nothing here is presented as P&L.
 */
export function PropertyFinance({ property }: { property: OverviewProperty }) {
  const statsQ = usePropertyOverviewStats(property.id);

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <PropertyHero
        property={property}
        blocks={statsQ.data?.blocksCount}
        beds={statsQ.data?.beds.total}
        residents={statsQ.data?.residents}
        isLoadingCounts={statsQ.isLoading}
      />
      <PropertyTabs slug={property.slug} />
      <FinanceWorkspace
        propertyId={property.id}
        area="admin"
        permissions={ADMIN_FINANCE_PERMISSIONS}
      />
    </div>
  );
}
