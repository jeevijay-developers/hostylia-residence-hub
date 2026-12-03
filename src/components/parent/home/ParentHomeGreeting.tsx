import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";

function firstNameOf(name: string | null | undefined): string {
  return (name ?? "").trim().split(/\s+/)[0] ?? "";
}

function greetingKey(hour: number): string {
  if (hour >= 5 && hour < 12) return "parent.home.greeting.morning";
  if (hour >= 12 && hour < 17) return "parent.home.greeting.afternoon";
  if (hour >= 17 && hour < 21) return "parent.home.greeting.evening";
  return "parent.home.greeting.night";
}

const dateEyebrowFmt = new Intl.DateTimeFormat("en-IN", {
  weekday: "long",
  day: "numeric",
  month: "long",
});

/**
 * Home greeting: date eyebrow, "Good morning, <parent first name>" and
 * "Here's how <child first name> is doing". The parent's name comes from the
 * same ["own-profile"] query the top-bar avatar menu uses (shared cache entry).
 * Visual only — the screen's sr-only <h1> is rendered by ParentScreen.
 */
export function ParentHomeGreeting({ childName }: { childName: string }) {
  const { t } = useTranslation();
  const { data: profile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
  });
  const parentFirstName = firstNameOf(profile?.preferred_name || profile?.full_name);
  const childFirstName = firstNameOf(childName);
  const now = new Date();
  const greeting = t(greetingKey(now.getHours()));

  return (
    <div className="relative overflow-hidden">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-12 h-40 w-56 rotate-12 rounded-full bg-primary/10 blur-2xl"
      />
      <div className="relative">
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
          {parentFirstName
            ? t("parent.home.greetingWithName", { greeting, name: parentFirstName })
            : greeting}
        </p>
        {childFirstName ? (
          <p className="mt-1 text-sm text-muted-foreground sm:text-base">
            {t("parent.home.childLine", { name: childFirstName })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
