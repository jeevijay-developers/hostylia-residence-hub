import { createFileRoute } from "@tanstack/react-router";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";
import { WardenNoticesPage } from "@/components/warden/WardenNoticesPage";

// Admin-granted Notices for an Accountant: the shared notices workspace, gated by
// accountantNoticesPermissions (In-app only). The guard + RLS enforce the `notices` key.
export const Route = createFileRoute("/_authenticated/accountant/notices")({
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="notices" title="Notices">
      <WardenNoticesPage />
    </StaffModuleGuard>
  ),
});
