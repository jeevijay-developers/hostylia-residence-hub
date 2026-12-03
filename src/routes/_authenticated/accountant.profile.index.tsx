import { createFileRoute } from "@tanstack/react-router";

import { AccountantProfileScreen } from "@/components/accountant/profile";

export const Route = createFileRoute("/_authenticated/accountant/profile/")({
  head: () => ({ meta: [{ title: "My Profile — Hostylia" }] }),
  component: AccountantProfileScreen,
});
