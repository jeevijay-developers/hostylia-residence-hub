import { createFileRoute } from "@tanstack/react-router";
import { RoleGuard } from "@/components/dashboard/RoleGuard";
import { WardenStaffPage } from "@/components/warden/WardenStaffPage";

export const Route = createFileRoute("/_authenticated/warden/staff")({
  head: () => ({ meta: [{ title: "Staff — Hostylia" }] }),
  component: () => (
    <RoleGuard allow={["WARDEN"]}>
      <WardenStaffPage />
    </RoleGuard>
  ),
});
