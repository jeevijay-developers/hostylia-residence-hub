import { createFileRoute } from "@tanstack/react-router";

import { WardenProfileScreen } from "@/components/warden/profile/WardenProfileScreen";

export const Route = createFileRoute("/_authenticated/warden/profile/")({
  head: () => ({ meta: [{ title: "My Profile — Hostylia" }] }),
  component: WardenProfileScreen,
});
