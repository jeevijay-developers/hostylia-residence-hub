import { createFileRoute } from "@tanstack/react-router";

import { ParentProfileEditScreen } from "@/components/parent/profile/ParentProfileEditScreen";

export const Route = createFileRoute("/_authenticated/parent/profile/edit")({
  head: () => ({ meta: [{ title: "Edit Profile — Hostylia" }] }),
  component: ParentProfileEditScreen,
});
