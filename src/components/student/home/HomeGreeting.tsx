import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";

import { fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";
import { getGreeting } from "@/lib/greeting";

/**
 * Home greeting: date eyebrow, "Good Morning, <first name>" heading and a
 * welcome line. The name comes from the same ["own-profile"] query the
 * Topbar avatar menu uses, so it shares that cache entry (no extra request).
 */
export function HomeGreeting() {
  const { data: profile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
  });
  const name = (profile?.preferred_name || profile?.full_name || "").trim();
  const firstName = name.split(/\s+/)[0] ?? "";
  const now = new Date();

  return (
    <div className="relative overflow-hidden">
      {/* Decorative soft wash, like the mockup's top-right wave. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-12 h-40 w-56 rotate-12 rounded-full bg-primary/10 blur-2xl"
      />
      <div className="relative">
        <p
          className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
          suppressHydrationWarning
        >
          {format(now, "EEEE, d MMMM")}
        </p>
        <h1
          className="mt-1.5 font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          suppressHydrationWarning
        >
          {getGreeting(now.getHours())}
          {firstName ? `, ${firstName}` : ""}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground sm:text-base">Welcome back to Hostylia</p>
      </div>
    </div>
  );
}
