import { createFileRoute } from "@tanstack/react-router";

import { AccountantProfileForm } from "@/components/accountant/profile";

export const Route = createFileRoute("/_authenticated/accountant/profile/edit")({
  head: () => ({ meta: [{ title: "Edit Profile — Hostylia" }] }),
  component: AccountantProfileForm,
});
