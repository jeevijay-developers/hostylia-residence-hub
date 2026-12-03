import { useLayoutEffect, useRef, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  HelpCircle,
  KeyRound,
  Loader2,
  Mail,
  MinusCircle,
  RotateCw,
  ShieldCheck,
  UserCog,
  X,
} from "lucide-react";

import {
  ProfileSectionCard,
  type DataCellProps,
} from "@/components/student/profile/ProfileSectionCard";
import { TonePill } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { Skeleton } from "@/components/ui/skeleton";
import type { WardenProfileModel } from "./use-warden-profile";
import { WardenEditField } from "./WardenProfileField";

const loadingValue = (width: string) => (
  <>
    <Skeleton className={`h-5 ${width}`} aria-hidden="true" />
    <span className="sr-only">Loading…</span>
  </>
);

/**
 * "Sign-in & Account" (read-only): login email (+ Verified), last login and
 * account status — the old "Account & Security" rows.
 *
 * The email shown is the auth user's email (the address the warden signs in
 * with, the one change-password re-authenticates against, and the one
 * "Verified" describes). profiles.email is editable and can differ, so it is
 * only the fallback (phone-OTP accounts, or the auth lookup failing), labelled
 * plain "Email" and never marked "Verified".
 */
export function WardenAccountCard({ model }: { model: WardenProfileModel }) {
  const { account, identity, assignment } = model;

  // `||`, not `??`: GoTrue can return "" as the email of a phone-only user.
  const isLoginEmail = !!account.authEmail;
  const shownEmail = account.authEmail || account.email;

  const emailValue = account.isLoading ? (
    loadingValue("w-40")
  ) : shownEmail ? (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="break-all">{shownEmail}</span>
      {isLoginEmail && account.isEmailVerified ? (
        <TonePill tone="success" icon={CheckCircle2}>
          Verified
        </TonePill>
      ) : null}
    </span>
  ) : null;

  const lastLogin = account.isLoading ? (
    loadingValue("w-32")
  ) : account.isError ? (
    <span className="font-medium text-muted-foreground">Unavailable</span>
  ) : (
    account.lastLogin
  );

  const status = assignment.isLoading ? (
    loadingValue("w-20")
  ) : identity.isActive === null ? (
    // Assignment lookup failed (retry lives on the Work Assignment card / header).
    <TonePill tone="muted" icon={HelpCircle}>
      Unavailable
    </TonePill>
  ) : identity.isActive ? (
    <TonePill tone="success" icon={CheckCircle2}>
      Active
    </TonePill>
  ) : (
    <TonePill tone="muted" icon={MinusCircle}>
      Inactive
    </TonePill>
  );

  const cells: DataCellProps[] = [
    {
      icon: Mail,
      label: isLoginEmail || account.isLoading ? "Login Email" : "Email",
      value: emailValue,
      // Full row on phones (long emails), first column from `sm`.
      className: "col-span-2 sm:col-span-1",
    },
    { icon: Clock, label: "Last Login", value: lastLogin },
    { icon: ShieldCheck, label: "Account Status", value: status },
  ];

  return (
    <ProfileSectionCard
      icon={UserCog}
      tone="info"
      title="Sign-in & Account"
      summary="Login email, last login, account status"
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
            Could not load your sign-in details.
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10"
            onClick={account.retry}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </div>
      ) : null}
    </ProfileSectionCard>
  );
}

type PasswordModel = WardenProfileModel["password"];

function PasswordField({
  id,
  label,
  autoComplete,
  placeholder,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  autoComplete: string;
  placeholder: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <WardenEditField label={label} htmlFor={id} error={error}>
      <PasswordInput
        id={id}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
    </WardenEditField>
  );
}

/**
 * The change-password form body. It lives inside the card's collapsible
 * content, which unmounts when closed; if focus was inside the form at that
 * point (e.g. a successful update closes the card under the submit button),
 * focus goes back to the card header.
 */
function PasswordForm({
  pw,
  getTrigger,
  onCancel,
}: {
  pw: PasswordModel;
  getTrigger: () => HTMLElement | null;
  onCancel: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const getTriggerRef = useRef(getTrigger);
  getTriggerRef.current = getTrigger;
  useLayoutEffect(() => {
    const form = formRef.current;
    return () => {
      if (!form || !form.contains(document.activeElement)) return;
      const getTriggerNow = getTriggerRef.current;
      requestAnimationFrame(() => getTriggerNow()?.focus());
    };
  }, []);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pw.canSubmit) pw.submit();
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      className="space-y-4"
      aria-label="Change password"
    >
      <PasswordField
        id="pw-current"
        label="Current Password"
        autoComplete="current-password"
        placeholder="Enter current password"
        value={pw.currentPassword}
        error={pw.errors.currentPassword}
        onChange={pw.setCurrentPassword}
      />
      <PasswordField
        id="pw-new"
        label="New Password"
        autoComplete="new-password"
        placeholder="Enter new password"
        value={pw.newPassword}
        error={pw.errors.password}
        onChange={pw.setNewPassword}
      />
      <PasswordField
        id="pw-confirm"
        label="Confirm Password"
        autoComplete="new-password"
        placeholder="Confirm new password"
        value={pw.confirmPassword}
        error={pw.errors.confirmPassword}
        onChange={pw.setConfirmPassword}
      />

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="min-h-10" onClick={onCancel}>
          <X className="h-4 w-4" aria-hidden="true" />
          Cancel
        </Button>
        <Button
          type="submit"
          id="warden-profile-update-password-btn"
          className="min-h-10"
          disabled={!pw.canSubmit}
          aria-busy={pw.isSubmitting || undefined}
        >
          {pw.isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          )}
          Update Password
        </Button>
      </div>
    </form>
  );
}

/**
 * "Password" card: expanding it opens the change-password form (the old
 * "Change Password" / "Hide Password Form" toggle). Collapsing keeps what was
 * typed; Cancel clears it. Validation (changePasswordSchema), the current-
 * password re-check, toasts and the reset on success live in
 * `useWardenProfile` (model.password), unchanged.
 */
export function WardenPasswordCard({ model }: { model: WardenProfileModel }) {
  const pw = model.password;
  const wrapperRef = useRef<HTMLDivElement>(null);

  // The card header (Radix CollapsibleTrigger — the only control in the card
  // carrying aria-expanded). It stays mounted while the form is closed.
  const getTrigger = () =>
    wrapperRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded]") ?? null;

  function handleCancel() {
    // Move focus before the form (and the focused Cancel button) unmounts.
    getTrigger()?.focus();
    pw.cancel();
  }

  return (
    <div ref={wrapperRef}>
      <ProfileSectionCard
        icon={KeyRound}
        tone="warning"
        title="Password"
        summary={
          <>
            <span aria-hidden="true" className="tracking-widest">
              ••••••••
            </span>
            <span className="sr-only">Hidden.</span>
            <span aria-hidden="true"> · </span>
            Change your password
          </>
        }
        isOpen={pw.isFormOpen}
        onOpenChange={pw.setFormOpen}
      >
        <PasswordForm pw={pw} getTrigger={getTrigger} onCancel={handleCancel} />
      </ProfileSectionCard>
    </div>
  );
}
