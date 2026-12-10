import type { ReactNode } from "react";

import { NotificationPreferencesCard } from "@/components/notifications/NotificationPreferencesCard";
import { AppearanceSettingsCard } from "@/components/settings/AppearanceSettingsCard";
import { SignOutCard } from "@/components/student/profile/security/SignOutCard";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState, WardenScreen } from "@/components/warden/ui";
import { useWardenProfile } from "./use-warden-profile";
import {
  WardenAddressCard,
  WardenAssignmentCard,
  WardenEmergencyContactCard,
  WardenPersonalInfoCard,
} from "./WardenProfileDetailCards";
import { WardenProfileEditSheet } from "./WardenProfileEditSheet";
import { WardenProfileHeader } from "./WardenProfileHeader";
import { WardenAccountCard, WardenPasswordCard } from "./WardenProfileSecurityCards";

const SCREEN_TITLE = "Profile";
/**
 * One max-w-3xl column at every size, like StudentProfileScreen. The section
 * cards' data strips are sized for a full-width column (up to 4 cells a row),
 * so they are never split into two half-width columns on desktop, where the
 * cells would get too narrow (labels truncating, values wrapping).
 */
const SCREEN_CLASS = "max-w-3xl";

/**
 * Warden Profile (/warden/profile), modelled on the student profile: an open
 * header (circular photo, name, role/status, Property | Block(s) | Employee ID
 * strip), then expandable section cards with tinted data strips — "Your
 * details" then "Account & security", in one centred column. Every edit happens in a per-section sheet; all data, validation
 * and writes live in `useWardenProfile`.
 */
export function WardenProfileScreen() {
  const result = useWardenProfile();

  if (result.status === "loading") return <WardenProfileSkeleton />;

  if (result.status === "error") {
    return (
      <WardenScreen title={SCREEN_TITLE} className={SCREEN_CLASS}>
        <WardenErrorState
          title="We couldn't load your profile."
          onRetry={result.retry}
          isRetrying={result.isRetrying}
        />
      </WardenScreen>
    );
  }

  const { model } = result;

  return (
    <WardenScreen title={SCREEN_TITLE} className={SCREEN_CLASS}>
      <WardenProfileHeader model={model} />

      <div className="space-y-5">
        <ProfileGroup label="Your details">
          <WardenPersonalInfoCard model={model} />
          <WardenEmergencyContactCard model={model} />
          <WardenAddressCard model={model} />
          <WardenAssignmentCard model={model} />
        </ProfileGroup>
        <ProfileGroup label="Account & security">
          <WardenAccountCard model={model} />
          <WardenPasswordCard model={model} />
          <NotificationPreferencesCard />
          <AppearanceSettingsCard />
          <SignOutCard />
        </ProfileGroup>
      </div>

      {/* One sheet per editable section; each is open only while it is `edit.target`. */}
      <WardenProfileEditSheet model={model} section="personal" />
      <WardenProfileEditSheet model={model} section="emergency" />
      <WardenProfileEditSheet model={model} section="address" />
    </WardenScreen>
  );
}

/**
 * A labelled column of cards. The label is a visual eyebrow, not a heading:
 * the cards' own <h2>s form the outline under the screen's sr-only <h1>.
 */
function ProfileGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="space-y-3">
      <p
        aria-hidden="true"
        className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {label}
      </p>
      {children}
    </section>
  );
}

function WardenProfileSkeleton() {
  return (
    <WardenScreen title={SCREEN_TITLE} className={SCREEN_CLASS}>
      <span className="sr-only" role="status">
        Loading your profile…
      </span>
      {/* Same open, edge-to-edge shape as WardenProfileHeader so nothing jumps when it loads. */}
      <div
        aria-hidden="true"
        className="-mx-4 -mt-6 space-y-5 border-b border-border/70 px-4 pb-5 pt-6 sm:-mx-6 sm:-mt-8 sm:px-6 sm:pt-8"
      >
        <div className="flex items-center gap-4 sm:gap-5">
          <Skeleton className="h-24 w-24 shrink-0 rounded-full sm:h-28 sm:w-28" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-40" />
            <div className="flex gap-1.5">
              <Skeleton className="h-7 w-20 rounded-full" />
              <Skeleton className="h-7 w-20 rounded-full" />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 rounded-lg" />
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="space-y-5">
        {Array.from({ length: 2 }).map((_, col) => (
          <div key={col} className="space-y-3">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-44 w-full rounded-2xl" />
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full rounded-2xl" />
            ))}
          </div>
        ))}
      </div>
    </WardenScreen>
  );
}
