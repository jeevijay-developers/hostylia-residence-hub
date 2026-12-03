import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { ChangePasswordForm } from "@/components/dashboard/ChangePasswordForm";
import { WardenScreen } from "@/components/warden/ui";

export const Route = createFileRoute("/_authenticated/warden/profile/change-password")({
  head: () => ({ meta: [{ title: "Change Password — Hostylia" }] }),
  component: ChangePasswordPage,
});

/**
 * Standalone change-password page (the profile screen's Password card offers
 * the same flow inline). The shared, role-agnostic ChangePasswordForm is used
 * unchanged — same schema, current-password re-check, toasts and redirect.
 */
function ChangePasswordPage() {
  const navigate = useNavigate();
  return (
    <WardenScreen title="Change Password" className="max-w-lg">
      <ChangePasswordForm onSuccess={() => navigate({ to: "/warden/profile" })} />
    </WardenScreen>
  );
}
