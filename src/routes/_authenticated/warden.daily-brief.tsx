import { createFileRoute } from "@tanstack/react-router";

import { WardenBriefScreen } from "@/components/warden/brief";

export const Route = createFileRoute("/_authenticated/warden/daily-brief")({
  head: () => ({ meta: [{ title: "Daily Brief — Hostylia" }] }),
  component: WardenBriefScreen,
});
