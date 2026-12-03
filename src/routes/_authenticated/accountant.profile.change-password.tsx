import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { AccountantScreen } from "@/components/accountant/ui";
import { ChangePasswordForm } from "@/components/dashboard/ChangePasswordForm";

export const Route = createFileRoute("/_authenticated/accountant/profile/change-password")({
  head: () => ({ meta: [{ title: "Change Password — Hostylia" }] }),
  component: ChangePasswordPage,
});

/**
 * Standalone change-password page (the profile screen's Password card offers
 * the same flow inline). The shared, role-agnostic ChangePasswordForm is used
 * unchanged — same schema, current-password re-check, toasts and redirect;
 * no captcha. AccountantScreen adds the sr-only <h1> the page lacked.
 */
function ChangePasswordPage() {
  const navigate = useNavigate();
  return (
    <AccountantScreen title="Change Password" className="max-w-lg">
      <ChangePasswordForm onSuccess={() => navigate({ to: "/accountant/profile" })} />
    </AccountantScreen>
  );
}
