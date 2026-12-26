import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ParentPageFrame } from "@/components/parent/ParentPageFrame";
import { ParentPaymentsScreen } from "@/components/parent/payments/ParentPaymentsScreen";
import { ParentScreen } from "@/components/parent/ui";
import { feesReturnSearchSchema } from "@/lib/easebuzz-result";

export const Route = createFileRoute("/_authenticated/parent/payments")({
  validateSearch: feesReturnSearchSchema,
  component: ParentPaymentsPage,
});

function ParentPaymentsPage() {
  const { t } = useTranslation();
  const { payment } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ParentScreen title={t("parent.payments.title")}>
      <ParentPageFrame requirePermission="can_view_finance">
        {(child) => (
          <ParentPaymentsScreen
            key={child.student_id}
            child={child}
            returnedPayment={payment}
            onReturnHandled={() => void navigate({ search: {}, replace: true })}
          />
        )}
      </ParentPageFrame>
    </ParentScreen>
  );
}
