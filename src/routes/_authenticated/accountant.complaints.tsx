import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { complaintsSearchSchema } from "@/schemas/staff-search";
import { WardenComplaintsPage } from "@/components/warden/WardenComplaintsPage";

// Admin-granted Complaints for an Accountant: the shared complaints workspace, gated by
// accountantComplaintsPermissions. The guard + RLS enforce the `complaints` key.
export const Route = createFileRoute("/_authenticated/accountant/complaints")({
  validateSearch: complaintsSearchSchema,
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="complaints" title="Complaints">
      <WardenComplaintsPage />
    </StaffModuleGuard>
  ),
});
