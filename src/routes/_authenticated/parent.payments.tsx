import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ParentPageFrame } from "@/components/parent/ParentPageFrame";
import { ParentPaymentsScreen } from "@/components/parent/payments/ParentPaymentsScreen";
import { ParentScreen } from "@/components/parent/ui";

export const Route = createFileRoute("/_authenticated/parent/payments")({
  component: ParentPaymentsPage,
});

function ParentPaymentsPage() {
  const { t } = useTranslation();
  return (
    <ParentScreen title={t("parent.payments.title")}>
      <ParentPageFrame requirePermission="can_view_finance">
        {(child) => <ParentPaymentsScreen key={child.student_id} child={child} />}
      </ParentPageFrame>
    </ParentScreen>
  );
}
