import { NoticesWorkspace } from "@/components/hostel/notices/NoticesWorkspace";
import { PropertyHero, PropertyTabs } from "@/components/hostel/overview/PropertyHero";
import type { OverviewProperty } from "@/components/hostel/overview/PropertyOverview";
import { ADMIN_NOTICES_PERMISSIONS } from "@/lib/notices-access";
import { usePropertyOverviewStats } from "@/lib/property-overview";

/** A property's Notices tab: the property header and tabs over the shared notices workspace. */
export function PropertyNotices({ property }: { property: OverviewProperty }) {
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
      <NoticesWorkspace
        tenantId={property.tenant_id}
        propertyId={property.id}
        area="admin"
        permissions={ADMIN_NOTICES_PERMISSIONS}
      />
    </div>
  );
}
