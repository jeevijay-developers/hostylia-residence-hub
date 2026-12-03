import { createFileRoute } from "@tanstack/react-router";

import { WardenActivityScreen } from "@/components/warden/activity";

export const Route = createFileRoute("/_authenticated/warden/activity")({
  head: () => ({ meta: [{ title: "Recent Activity — Hostylia" }] }),
  component: WardenActivityScreen,
});
