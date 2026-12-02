import { ComplaintsWorkspace } from "@/components/hostel/complaints/ComplaintsWorkspace";
import { PropertyHero, PropertyTabs } from "@/components/hostel/overview/PropertyHero";
import type { OverviewProperty } from "@/components/hostel/overview/PropertyOverview";
import { ADMIN_COMPLAINTS_PERMISSIONS } from "@/lib/complaints-access";
import { usePropertyOverviewStats } from "@/lib/property-overview";

/** A property's Complaints tab: the property header and tabs over the shared complaints workspace. */
export function PropertyComplaints({ property }: { property: OverviewProperty }) {
  const heroQ = usePropertyOverviewStats(property.id);

  return (
    <div className="w-full space-y-4 sm:space-y-5">
      <PropertyHero
        property={property}
        blocks={heroQ.data?.blocksCount}
        beds={heroQ.data?.beds.total}
        residents={heroQ.data?.residents}
        isLoadingCounts={heroQ.isLoading}
      />
      <PropertyTabs slug={property.slug} />
      <ComplaintsWorkspace
        tenantId={property.tenant_id}
        propertyId={property.id}
        propertySlug={property.slug}
        area="admin"
        permissions={ADMIN_COMPLAINTS_PERMISSIONS}
      />
    </div>
  );
}
