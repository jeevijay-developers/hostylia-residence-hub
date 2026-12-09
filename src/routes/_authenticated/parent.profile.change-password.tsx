import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentPasswordForm } from "@/components/parent/profile/ParentPasswordForm";
import { useParentPasswordChange } from "@/components/parent/profile/use-parent-password-change";
import { ParentNotice, ParentScreen } from "@/components/parent/ui";
import { softCardClasses } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/parent/profile/change-password")({
  head: () => ({ meta: [{ title: "Change Password — Hostylia" }] }),
  component: ChangePasswordPage,
});

/**
 * Standalone change-password screen. Same flow as before (validate ->
 * re-sign-in with the current password -> updateUser -> back to the profile),
 * now via the parent's own translated form (shared with the Password card on
 * /parent/profile). The dashboard ChangePasswordForm used by other roles is
 * unchanged.
 */
function ChangePasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const goToProfile = () => void navigate({ to: "/parent/profile" });
  const pw = useParentPasswordChange({ onSuccess: goToProfile });

  return (
    <ParentScreen title={t("parent.profileScreen.changePasswordTitle")} width="narrow">
      <ParentNotice
        icon={ShieldCheck}
        tone="primary"
        title={t("parent.profileScreen.password.tipTitle")}
        body={t("parent.profileScreen.password.tipBody")}
      />
      <section className={cn(softCardClasses, "p-4 sm:p-5")}>
        <ParentPasswordForm pw={pw} onCancel={goToProfile} />
      </section>
    </ParentScreen>
  );
}
