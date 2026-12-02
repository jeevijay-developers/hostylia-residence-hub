import { useLayoutEffect, useRef, type FormEvent } from "react";
import { KeyRound, Loader2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { EditField } from "../ProfileFormFields";
import { ProfileSectionCard } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

interface PasswordFieldProps {
  id: string;
  label: string;
  autoComplete: string;
  placeholder: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}

function PasswordField({
  id,
  label,
  autoComplete,
  placeholder,
  value,
  error,
  onChange,
}: PasswordFieldProps) {
  return (
    <EditField label={label} htmlFor={id} error={error}>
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
    </EditField>
  );
}

type PasswordModel = StudentProfileModel["password"];

/**
 * The form body. Lives inside the card's CollapsibleContent (and the Security
 * tab panel), both of which unmount when closed. On unmount it returns focus
 * to the card header if it was inside the form (successful update closes the
 * card under the focused submit button). Runs as a layout cleanup, i.e. before
 * React detaches the DOM, so `activeElement` is still accurate; the focus move
 * waits a frame until the nodes are gone.
 */
function ChangePasswordForm({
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
          id="student-profile-update-password-btn"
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
 * typed, Cancel clears it — same as before. Validation (changePasswordSchema),
 * re-authentication, toasts and the reset on success all live in
 * `useStudentProfile` (model.password).
 */
export function ChangePasswordCard({ model }: { model: StudentProfileModel }) {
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
        <ChangePasswordForm pw={pw} getTrigger={getTrigger} onCancel={handleCancel} />
      </ProfileSectionCard>
    </div>
  );
}
