import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ParentPageFrame } from "@/components/parent/ParentPageFrame";
import { ParentGatePassScreen } from "@/components/parent/gate-pass/ParentGatePassScreen";
import { ParentScreen } from "@/components/parent/ui";

export const Route = createFileRoute("/_authenticated/parent/gate-pass")({
  component: ParentGatePassPage,
});

function ParentGatePassPage() {
  const { t } = useTranslation();
  return (
    <ParentScreen title={t("parent.gatePass.title")}>
      <ParentPageFrame requirePermission="can_view_gate_events">
        {(child) => <ParentGatePassScreen key={child.student_id} child={child} />}
      </ParentPageFrame>
    </ParentScreen>
  );
}
