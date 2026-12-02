import { PropertyHero, PropertyTabs } from "@/components/hostel/overview/PropertyHero";
import type { OverviewProperty } from "@/components/hostel/overview/PropertyOverview";
import { StudentsWorkspace } from "@/components/hostel/students/StudentsWorkspace";
import { usePropertyOverviewStats } from "@/lib/property-overview";
import { ADMIN_STUDENTS_PERMISSIONS } from "@/lib/students-access";

/** A property's Students tab: the property header and tabs over the shared students workspace. */
export function PropertyStudents({ property }: { property: OverviewProperty }) {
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
      <StudentsWorkspace
        tenantId={property.tenant_id}
        propertyId={property.id}
        propertySlug={property.slug}
        isPropertyActive={property.status.toUpperCase() === "ACTIVE"}
        area="admin"
        permissions={ADMIN_STUDENTS_PERMISSIONS}
      />
    </div>
  );
}
