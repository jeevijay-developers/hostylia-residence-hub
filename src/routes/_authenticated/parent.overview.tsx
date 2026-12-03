import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ParentHomeScreen } from "@/components/parent/home/ParentHomeScreen";
import { ParentPageFrame } from "@/components/parent/ParentPageFrame";
import { ParentScreen } from "@/components/parent/ui";

export const Route = createFileRoute("/_authenticated/parent/overview")({
  component: ParentOverviewPage,
});

function ParentOverviewPage() {
  const { t } = useTranslation();
  return (
    <ParentScreen title={t("parent.home.title")}>
      {/* The switcher is rendered by ParentHomeScreen, under the greeting. */}
      <ParentPageFrame hideSwitcher>{() => <ParentHomeScreen />}</ParentPageFrame>
    </ParentScreen>
  );
}
