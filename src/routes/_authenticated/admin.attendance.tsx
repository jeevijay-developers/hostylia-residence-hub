import { createFileRoute } from "@tanstack/react-router";
import { Building2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import { AttendanceWorkspace } from "@/components/attendance/workspace/AttendanceWorkspace";
import { ADMIN_ATTENDANCE_PERMISSIONS } from "@/lib/attendance-access";
import { usePropertyStore } from "@/stores/property-store";

export const Route = createFileRoute("/_authenticated/admin/attendance")({
  component: AdminAttendancePage,
});

/** Hostel Admin: the shared Attendance workspace for the active property. */
function AdminAttendancePage() {
  const propertyId = usePropertyStore((s) => s.activePropertyId);

  if (!propertyId) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Card className="max-w-md rounded-2xl border-border/80 p-8 text-center shadow-card-ambient">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
            <Building2 className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-4 font-display text-xl font-semibold text-foreground">Attendance</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Select a property from the switcher first.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <AttendanceWorkspace
      // Remount per property so filters, pages, selection and dialogs never leak across.
      key={propertyId}
      area="admin"
      propertyId={propertyId}
      permissions={ADMIN_ATTENDANCE_PERMISSIONS}
    />
  );
}
