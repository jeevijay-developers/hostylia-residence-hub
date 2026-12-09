import { AlertCircle, RotateCw, UserX, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NotificationPreferencesCard } from "@/components/notifications/NotificationPreferencesCard";
import { AppearanceSettingsCard } from "@/components/settings/AppearanceSettingsCard";
import {
  ParentNotice,
  ParentScreen,
  parentColumnClasses,
  parentSplitClasses,
} from "@/components/parent/ui";
import { SectionTitle, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ParentLinkedChildCard } from "./ParentLinkedChildCard";
import { ParentProfileEditSheet } from "./ParentProfileEditSheet";
import { ParentProfileHeader } from "./ParentProfileHeader";
import {
  AccountSection,
  ContactSection,
  PasswordSection,
  PersonalInfoSection,
  SignOutSection,
} from "./ParentProfileSections";
import { useParentProfile, type ParentProfileModel } from "./use-parent-profile";

/**
 * Parent Profile: open header (photo, name, status, Mobile | Children |
 * Occupation), section cards with data strips (personal, contact & address,
 * sign-in & account, password), the linked children with what this guardian
 * may see for each (read-only), and sign out. All data, validation and writes
 * live in `useParentProfile`; edits happen in one sheet.
 *
 * Desktop (`lg`): the header spans the top; the account sections fill the
 * main column and linked children, notification preferences and sign out sit
 * in the side column (DOM order = phone order).
 */
export function ParentProfileScreen() {
  const { t } = useTranslation();
  const model = useParentProfile();
  const title = t("parent.profileScreen.title");

  if (model.status === "loading") {
    return (
      <ParentScreen title={title}>
        <div aria-busy="true" className="space-y-5">
          <span className="sr-only" role="status">
            {t("parent.profileScreen.loading")}
          </span>
          <div className={cn(softCardClasses, "space-y-5 p-4 sm:p-5")}>
            <div className="flex items-center gap-4">
              <Skeleton className="h-24 w-24 shrink-0 rounded-full sm:h-28 sm:w-28" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10 rounded-lg" />
              ))}
            </div>
          </div>
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-2xl" />
          ))}
        </div>
      </ParentScreen>
    );
  }

  if (model.status === "error") {
    return (
      <ParentScreen title={title}>
        <ParentNotice
          icon={AlertCircle}
          tone="danger"
          title={t("parent.profileScreen.loadErrorTitle")}
          body={t("parent.profileScreen.loadErrorBody")}
          action={
            <Button type="button" variant="outline" className="min-h-10" onClick={model.retry}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              {t("parent.frame.retry")}
            </Button>
          }
        />
      </ParentScreen>
    );
  }

  if (model.status === "missing") {
    return (
      <ParentScreen title={title}>
        <ParentNotice
          icon={UserX}
          title={t("parent.profileScreen.missingTitle")}
          body={t("parent.profileScreen.missingBody")}
        />
        <SignOutSection />
      </ParentScreen>
    );
  }

  return (
    <ParentScreen title={title}>
      <ParentProfileHeader model={model} />
      <div className={parentSplitClasses}>
        <div className={parentColumnClasses.main}>
          <div className="space-y-3">
            <PersonalInfoSection model={model} />
            <ContactSection model={model} />
            <AccountSection model={model} />
            <PasswordSection model={model} />
          </div>
        </div>
        <div className={parentColumnClasses.side}>
          <LinkedChildrenSection model={model} />
          <NotificationPreferencesCard />
          <AppearanceSettingsCard />
          <SignOutSection />
        </div>
      </div>
      <ParentProfileEditSheet model={model} />
    </ParentScreen>
  );
}

function LinkedChildrenSection({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const { children } = model;
  const items = children.relations.flatMap((rel) =>
    rel.students ? [{ rel, student: rel.students }] : [],
  );

  return (
    <section aria-labelledby="parent-linked-children-title" className="space-y-3">
      <SectionTitle
        id="parent-linked-children-title"
        title={t("parent.profileScreen.childrenTitle")}
      />
      {children.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-36 w-full rounded-2xl" />
        </div>
      ) : children.isError ? (
        <ParentNotice
          icon={AlertCircle}
          tone="danger"
          title={t("parent.profileScreen.childrenError")}
          action={
            <Button type="button" variant="outline" className="min-h-10" onClick={children.retry}>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              {t("parent.frame.retry")}
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <ParentNotice
          icon={Users}
          title={t("parent.frame.noChildrenTitle")}
          body={t("parent.noChildren")}
        />
      ) : (
        <ul className="space-y-3">
          {items.map(({ rel, student }) => (
            <ParentLinkedChildCard
              key={rel.student_id}
              relation={rel}
              student={student}
              linked={children.linkedById.get(rel.student_id)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
