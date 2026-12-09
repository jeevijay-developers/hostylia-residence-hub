import type { ReactNode } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { AlertCircle, RotateCw, UserX, type LucideIcon } from "lucide-react";

import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ProfileEditSheet } from "./ProfileEditSheet";
import { ProfileHeaderCard } from "./ProfileHeaderCard";
import { PROFILE_TAB_ITEMS, PROFILE_TABS, type ProfileTab } from "./profile-tabs";
import { AcademicTab } from "./tabs/AcademicTab";
import { KycTab } from "./tabs/KycTab";
import { PersonalTab } from "./tabs/PersonalTab";
import { SecurityTab } from "./tabs/SecurityTab";
import { useStudentProfile, type StudentProfileModel } from "./use-student-profile";

const SCREEN_TITLE = "Profile";
/** The same max-w-6xl frame as the other dashboards; tab panels flow into two columns from `lg`. */
const WRAPPER = "mx-auto w-full max-w-6xl space-y-5";
/**
 * Section cards: one column on phones; a two-column masonry flow from `lg`
 * (CSS columns, so cards of different heights pack without row gaps and the
 * reading order is still top-to-bottom, then the next column).
 */
const PANEL_CLASSES =
  "space-y-3 lg:columns-2 lg:gap-4 lg:space-y-0 lg:[&>*]:mb-4 lg:[&>*]:break-inside-avoid";

/**
 * Student Profile (mockups 31/32): header card, a 4-tab control (tab kept in
 * the URL `?tab=` by the route) and the active tab's section cards. All data,
 * validation and writes live in `useStudentProfile`; every section's edit
 * sheet is mounted here so any tab can open one via `model.edit.begin(…)`.
 */
export function StudentProfileScreen({
  tab,
  onTabChange,
}: {
  tab: ProfileTab;
  onTabChange: (tab: ProfileTab) => void;
}) {
  const result = useStudentProfile();

  if (result.status === "loading") return <ProfileSkeleton />;

  if (result.status === "error") {
    return (
      <ProfileMessage
        icon={AlertCircle}
        title="We couldn't load your profile."
        action={
          <Button type="button" variant="outline" className="min-h-10" onClick={result.retry}>
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        }
      />
    );
  }

  if (result.status === "not-linked") {
    return (
      <ProfileMessage
        icon={UserX}
        title="No student record is linked to your account yet."
        description="Ask your hostel office to link your account to your student record."
      />
    );
  }

  const { model } = result;

  return (
    <div className={WRAPPER}>
      <h1 className="sr-only">{SCREEN_TITLE}</h1>
      <ProfileHeaderCard model={model} />

      <TabsPrimitive.Root
        value={tab}
        onValueChange={(next) => {
          const match = PROFILE_TABS.find((t) => t === next);
          if (match) onTabChange(match);
        }}
        className="space-y-4"
      >
        <TabsPrimitive.List
          aria-label="Profile sections"
          className="grid grid-cols-4 gap-1 rounded-2xl border border-border/70 bg-card p-1 shadow-card-ambient"
        >
          {PROFILE_TAB_ITEMS.map(({ value, label, icon: Icon }) => (
            <TabsPrimitive.Trigger
              key={value}
              value={value}
              className={cn(
                "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-xs font-medium text-muted-foreground transition-colors min-[400px]:text-[13px] sm:text-sm",
                "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                "data-[state=active]:bg-primary data-[state=active]:font-semibold data-[state=active]:text-primary-foreground data-[state=active]:shadow-sm",
              )}
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="max-w-full truncate">{label}</span>
            </TabsPrimitive.Trigger>
          ))}
        </TabsPrimitive.List>

        <ProfileTabPanel value="personal">
          <PersonalTab model={model} />
        </ProfileTabPanel>
        <ProfileTabPanel value="academic">
          <AcademicTab model={model} />
        </ProfileTabPanel>
        <ProfileTabPanel value="kyc">
          <KycTab model={model} />
        </ProfileTabPanel>
        <ProfileTabPanel value="security">
          <SecurityTab model={model} />
        </ProfileTabPanel>
      </TabsPrimitive.Root>

      <ProfileEditSheets model={model} />
    </div>
  );
}

function ProfileTabPanel({ value, children }: { value: ProfileTab; children: ReactNode }) {
  return (
    <TabsPrimitive.Content
      value={value}
      className={cn(
        PANEL_CLASSES,
        "rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {children}
    </TabsPrimitive.Content>
  );
}

/** One sheet per editable section; each is open only while it is `edit.target`. */
function ProfileEditSheets({ model }: { model: StudentProfileModel }) {
  return (
    <>
      <ProfileEditSheet model={model} section="personal" />
      <ProfileEditSheet model={model} section="academic" />
      <ProfileEditSheet model={model} section="emergency" />
      <ProfileEditSheet model={model} section="address" />
    </>
  );
}

function ProfileSkeleton() {
  return (
    <div className={WRAPPER} aria-busy="true">
      <h1 className="sr-only">{SCREEN_TITLE}</h1>
      <span className="sr-only" role="status">
        Loading your profile…
      </span>
      {/* Same open, edge-to-edge shape as ProfileHeaderCard so nothing jumps when it loads. */}
      <div className="-mx-4 -mt-22 space-y-5 border-b border-border/70 px-4 pb-5 pt-22 sm:-mx-6 sm:-mt-24 sm:px-6 sm:pt-24 lg:-mt-8 lg:pt-8">
        <div className="flex items-center gap-4">
          <Skeleton className="h-24 w-24 shrink-0 rounded-full sm:h-28 sm:w-28" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 rounded-lg" />
          ))}
        </div>
      </div>
      <Skeleton className="h-16 w-full rounded-2xl" />
      <div className={PANEL_CLASSES}>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className={cn("w-full rounded-2xl", i % 2 ? "h-40" : "h-56")} />
        ))}
      </div>
    </div>
  );
}

function ProfileMessage({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <h1 className="sr-only">{SCREEN_TITLE}</h1>
      <div
        className={cn(
          softCardClasses,
          "flex flex-col items-center gap-3 p-8 text-center text-sm text-muted-foreground",
        )}
      >
        <Icon className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p>{description}</p> : null}
        {action}
      </div>
    </div>
  );
}
