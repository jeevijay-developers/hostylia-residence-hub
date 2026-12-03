import { createFileRoute } from "@tanstack/react-router";

import { AccountantReportsScreen } from "@/components/accountant/reports";
import { StaffModuleGuard } from "@/components/dashboard/RoleGuard";

/**
 * Accountant reports (collections & aging, occupancy) — gated on the
 * `reports_view` module exactly as before. See AccountantReportsScreen.
 */
export const Route = createFileRoute("/_authenticated/accountant/reports")({
  head: () => ({ meta: [{ title: "Reports — Hostylia" }] }),
  component: () => (
    <StaffModuleGuard role="ACCOUNTANT" module="reports_view" title="Reports">
      <AccountantReportsScreen />
    </StaffModuleGuard>
  ),
});
