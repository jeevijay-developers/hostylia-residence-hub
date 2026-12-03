import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import { ParentComplaintsScreen } from "@/components/parent/complaints/ParentComplaintsScreen";
import { ParentPageFrame, useParentChild } from "@/components/parent/ParentPageFrame";
import { ParentScreen } from "@/components/parent/ui";
import type { ParentChild } from "@/lib/parent";

export const Route = createFileRoute("/_authenticated/parent/complaints")({
  // `complaintId` lets a notification jump straight to that complaint.
  validateSearch: z.object({ complaintId: z.string().uuid().optional() }),
  component: ParentComplaintsPage,
});

function ParentComplaintsPage() {
  const { t } = useTranslation();
  const { complaintId } = Route.useSearch();
  return (
    <ParentScreen title={t("parent.complaints.title")}>
      <ParentPageFrame requirePermission="can_view_complaints">
        {(child) => <ComplaintsForChild child={child} highlightId={complaintId} />}
      </ParentPageFrame>
    </ParentScreen>
  );
}

function ComplaintsForChild({ child, highlightId }: { child: ParentChild; highlightId?: string }) {
  const { userId } = useParentChild();
  // Keyed by child so the filter, open form and details sheet reset on switch.
  return (
    <ParentComplaintsScreen
      key={child.student_id}
      child={child}
      userId={userId}
      highlightId={highlightId}
    />
  );
}
