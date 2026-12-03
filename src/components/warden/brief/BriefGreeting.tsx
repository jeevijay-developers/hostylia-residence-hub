import { useQuery } from "@tanstack/react-query";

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
 */
export function BriefGreeting() {
  const { data: profile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
  });
  const name = (profile?.preferred_name || profile?.full_name || "").trim();
  const firstName = name.split(/\s+/)[0] ?? "";
  const now = new Date();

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
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">
          Here&apos;s your hostel at a glance today
        </p>
      </div>
    </div>
  );
}
