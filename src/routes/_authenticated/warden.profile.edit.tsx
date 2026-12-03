import { createFileRoute } from "@tanstack/react-router";

import { WardenProfileForm } from "@/components/warden/profile/WardenProfileForm";

export const Route = createFileRoute("/_authenticated/warden/profile/edit")({
  head: () => ({ meta: [{ title: "Edit Profile — Hostylia" }] }),
  component: WardenProfileForm,
});
