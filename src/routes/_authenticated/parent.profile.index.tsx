import { createFileRoute } from "@tanstack/react-router";

import { ParentProfileScreen } from "@/components/parent/profile/ParentProfileScreen";

export const Route = createFileRoute("/_authenticated/parent/profile/")({
  head: () => ({ meta: [{ title: "My Profile — Hostylia" }] }),
  component: ParentProfileScreen,
});
