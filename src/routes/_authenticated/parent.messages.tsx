import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ParentMessagesScreen } from "@/components/parent/messages/ParentMessagesScreen";
import { ParentPageFrame, useParentChild } from "@/components/parent/ParentPageFrame";
import { ParentScreen } from "@/components/parent/ui";
import type { ParentChild } from "@/lib/parent";

export const Route = createFileRoute("/_authenticated/parent/messages")({
  component: ParentMessagesPage,
});

function ParentMessagesPage() {
  const { t } = useTranslation();
  return (
    <ParentScreen title={t("parent.messages.title")}>
      <ParentPageFrame>{(child) => <ChatForChild child={child} />}</ParentPageFrame>
    </ParentScreen>
  );
}

function ChatForChild({ child }: { child: ParentChild }) {
  const { userId } = useParentChild();
  // Keyed by child so the draft message never carries over to another child's chat.
  return <ParentMessagesScreen key={child.student_id} child={child} userId={userId} />;
}
