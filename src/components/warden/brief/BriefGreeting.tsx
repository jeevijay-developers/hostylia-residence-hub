import { useQuery } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";

import { fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";
import { getGreeting } from "@/lib/greeting";

const dateEyebrowFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/**
 * Daily Brief greeting, modelled on the student Home greeting: date eyebrow,
 * "Good Morning, <first name>" and a one-line lead. No property pill: a
 * Warden works in one property, so its name would only repeat on every
 * screen. The name shares the top bar's ["own-profile"] cache entry. Visual
 * only — the screen's sr-only <h1> comes from WardenScreen.
 *
 * `variant="inline"` (desktop, lg+): the reference screens have no big visible
 * heading, so the greeting becomes one modest line with the date as a chip on
 * the right of the row (like the module pages' right-aligned actions row).
 */
export function BriefGreeting({
  variant = "hero",
  lead = "Here's your hostel at a glance today",
}: {
  variant?: "hero" | "inline";
  /** The one-line lead after the greeting (the Accountant Dashboard reuses this greeting). */
  lead?: string;
}) {
  const { data: profile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
  });
  const name = (profile?.preferred_name || profile?.full_name || "").trim();
  const firstName = name.split(/\s+/)[0] ?? "";
  const now = new Date();

  if (variant === "inline") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-sm text-muted-foreground" suppressHydrationWarning>
          <span className="font-semibold text-foreground">
            {getGreeting(now.getHours())}
            {firstName ? `, ${firstName}` : ""}
          </span>
          <span aria-hidden="true"> · </span>
          {lead}
        </p>
        <span
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border/80 bg-card px-3 text-sm font-medium text-foreground shadow-card-ambient"
          suppressHydrationWarning
        >
          <CalendarDays className="h-4 w-4 text-primary" aria-hidden="true" />
          {dateEyebrowFmt.format(now)}
        </span>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-12 h-40 w-56 rotate-12 rounded-full bg-primary/10 blur-2xl"
      />
      <div className="relative min-w-0">
        <p
          className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
          suppressHydrationWarning
        >
          {dateEyebrowFmt.format(now)}
        </p>
        <p
          className="mt-1.5 font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          suppressHydrationWarning
        >
          {getGreeting(now.getHours())}
          {firstName ? `, ${firstName}` : ""}
        </p>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">{lead}</p>
      </div>
    </div>
  );
}
