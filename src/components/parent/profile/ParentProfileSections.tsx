import { useRef, useState } from "react";
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  CircleCheck,
  CircleMinus,
  Clock,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Phone,
  RotateCw,
  ShieldCheck,
  User,
  UserCog,
  UserRoundPen,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { SignOutDialog } from "@/components/dashboard/SignOutDialog";
import {
  ProfileSectionCard,
  type DataCellProps,
} from "@/components/student/profile/ProfileSectionCard";
import { IconTile, TonePill, softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { ParentPasswordForm } from "./ParentPasswordForm";
import { guardianStatusLabel, relationshipLabel } from "./profile-format";
import type { ParentProfileModel } from "./use-parent-profile";

/** Personal information: name, relationship, mobile (read-only), occupation. */
export function PersonalInfoSection({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const { identity, edit } = model;
  const cells: DataCellProps[] = [
    { icon: UserRoundPen, label: t("parent.profileScreen.fullName"), value: identity.fullName },
    {
      icon: Users,
      label: t("parent.profileScreen.relationship"),
      value: relationshipLabel(t, identity.relationship) ?? t("parent.profileScreen.guardian"),
    },
    { icon: Phone, label: t("parent.profileScreen.mobile"), value: identity.phone },
    { icon: Briefcase, label: t("parent.profileScreen.occupation"), value: identity.occupation },
  ];
  return (
    <ProfileSectionCard
      icon={User}
      tone="info"
      title={t("parent.profileScreen.personalTitle")}
      summary={t("parent.profileScreen.personalSummary")}
      cells={cells}
      stripColumns={2}
      isDefaultOpen
      editAction={{
        onClick: edit.begin,
        label: t("parent.profileScreen.edit"),
        ariaLabel: t("parent.profileScreen.editPersonal"),
        disabled: edit.isOpen,
      }}
    />
  );
}

/** Contact & address: guardian email and postal address. */
export function ContactSection({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const { contact, edit } = model;
  const cells: DataCellProps[] = [
    {
      icon: Mail,
      label: t("parent.profileScreen.email"),
      value: contact.email,
      valueClassName: "break-all",
      // One explicit column from sm up: span it fully so the email and the
      // wide address cell line up (a plain col-span-2 adds an implicit track).
      className: "col-span-2 sm:col-span-full",
    },
    {
      icon: MapPin,
      label: t("parent.profileScreen.address"),
      value: contact.address,
      isWide: true,
    },
  ];
  return (
    <ProfileSectionCard
      icon={MapPin}
      tone="primary"
      title={t("parent.profileScreen.contactTitle")}
      summary={t("parent.profileScreen.contactSummary")}
      cells={cells}
      stripColumns={1}
      editAction={{
        onClick: edit.begin,
        label: t("parent.profileScreen.edit"),
        ariaLabel: t("parent.profileScreen.editContact"),
        disabled: edit.isOpen,
      }}
    />
  );
}

/** Sign-in & account: login email (+ verified), last login, account status. */
export function AccountSection({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const { account, identity } = model;

  const loading = (
    <>
      <Skeleton className="h-5 w-32" aria-hidden="true" />
      <span className="sr-only">{t("parent.profileScreen.loading")}</span>
    </>
  );

  const emailValue = account.isLoading ? (
    loading
  ) : account.authEmail ? (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="break-all">{account.authEmail}</span>
      {account.isEmailVerified ? (
        <TonePill tone="success" icon={CheckCircle2}>
          {t("parent.profileScreen.verified")}
        </TonePill>
      ) : null}
    </span>
  ) : null;

  const lastLogin = account.isLoading ? (
    loading
  ) : account.isError ? (
    <span className="font-medium text-muted-foreground">
      {t("parent.profileScreen.unavailable")}
    </span>
  ) : (
    account.lastLogin
  );

  const cells: DataCellProps[] = [
    {
      icon: Mail,
      label: t("parent.profileScreen.loginEmail"),
      value: emailValue,
      className: "col-span-2 sm:col-span-1",
    },
    { icon: Clock, label: t("parent.profileScreen.lastLogin"), value: lastLogin },
    {
      icon: ShieldCheck,
      label: t("parent.profileScreen.accountStatus"),
      value: identity.isActive ? (
        <TonePill tone="success" icon={CircleCheck}>
          {t("parent.profileScreen.active")}
        </TonePill>
      ) : (
        <TonePill tone="muted" icon={CircleMinus}>
          {guardianStatusLabel(t, identity.rawStatus) ?? t("parent.profileScreen.inactive")}
        </TonePill>
      ),
    },
  ];

  return (
    <ProfileSectionCard
      icon={UserCog}
      title={t("parent.profileScreen.accountTitle")}
      summary={t("parent.profileScreen.accountSummary")}
      cells={cells}
      stripColumns={3}
    >
      {account.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("parent.profileScreen.accountError")}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10"
            onClick={account.retry}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("parent.frame.retry")}
          </Button>
        </div>
      ) : null}
    </ProfileSectionCard>
  );
}

/**
 * Password card: expanding it shows the change-password form. Collapsing keeps
 * what was typed, Cancel clears it. Validation, re-authentication and toasts
 * live in `useParentPasswordChange` (via model.password), unchanged.
 */
export function PasswordSection({ model }: { model: ParentProfileModel }) {
  const { t } = useTranslation();
  const pw = model.password;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const getTrigger = () =>
    wrapperRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded]") ?? null;

  function handleCancel() {
    getTrigger()?.focus();
    pw.cancel();
  }

  return (
    <div ref={wrapperRef}>
      <ProfileSectionCard
        icon={KeyRound}
        tone="warning"
        title={t("parent.profileScreen.password.title")}
        summary={
          <>
            <span aria-hidden="true" className="tracking-widest">
              ••••••••
            </span>
            <span className="sr-only">{t("parent.profileScreen.password.hidden")}</span>
            <span aria-hidden="true"> · </span>
            {t("parent.profileScreen.password.summary")}
          </>
        }
        isOpen={pw.isFormOpen}
        onOpenChange={pw.setFormOpen}
      >
        <ParentPasswordForm pw={pw} getTrigger={getTrigger} onCancel={handleCancel} />
      </ProfileSectionCard>
    </div>
  );
}

/** Sign-out row; confirms with the shared SignOutDialog. */
export function SignOutSection() {
  const { t } = useTranslation();
  const [isDialogOpen, setDialogOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  function handleOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) requestAnimationFrame(() => buttonRef.current?.focus());
  }

  return (
    <>
      <section className={cn(softCardClasses, "p-3 sm:p-4")}>
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setDialogOpen(true)}
          aria-haspopup="dialog"
          className="group flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <IconTile icon={LogOut} tone="danger" size="md" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-base font-semibold text-destructive">
              {t("parent.profileScreen.signOut")}
            </span>
            <span className="mt-0.5 block truncate text-sm text-muted-foreground">
              {t("parent.profileScreen.signOutHint")}
            </span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </section>
      <SignOutDialog
        open={isDialogOpen}
        onOpenChange={handleOpenChange}
        title={t("parent.profileScreen.signOutTitle")}
        confirmLabel={t("parent.profileScreen.signOut")}
      />
    </>
  );
}
