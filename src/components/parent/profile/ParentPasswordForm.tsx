import { useLayoutEffect, useRef, type FormEvent } from "react";
import { KeyRound, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EditField } from "@/components/student/profile/ProfileFormFields";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import type { ParentPasswordChange } from "./use-parent-password-change";

/**
 * The parent change-password form (translated labels, inline errors tied to
 * each input). Used inside the Password card on /parent/profile and on the
 * standalone /parent/profile/change-password route; state and the
 * re-authenticate-then-update flow come from `useParentPasswordChange`.
 */
export function ParentPasswordForm({
  pw,
  getTrigger,
  onCancel,
}: {
  pw: ParentPasswordChange;
  /** Where focus goes if the form unmounts while focused (e.g. the card header). */
  getTrigger?: () => HTMLElement | null;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  const getTriggerRef = useRef(getTrigger);
  getTriggerRef.current = getTrigger;
  // On unmount (e.g. a successful update closes the card), return focus to the
  // trigger if it was inside the form.
  useLayoutEffect(() => {
    const form = formRef.current;
    return () => {
      if (!form || !form.contains(document.activeElement)) return;
      const getTriggerNow = getTriggerRef.current;
      if (!getTriggerNow) return;
      requestAnimationFrame(() => getTriggerNow()?.focus());
    };
  }, []);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pw.canSubmit) pw.submit();
  }

  const fields = [
    {
      id: "pw-current",
      label: t("parent.profileScreen.password.current"),
      placeholder: t("parent.profileScreen.password.currentPlaceholder"),
      autoComplete: "current-password",
      value: pw.currentPassword,
      onChange: pw.setCurrentPassword,
      error: pw.errors.currentPassword,
    },
    {
      id: "pw-new",
      label: t("parent.profileScreen.password.new"),
      placeholder: t("parent.profileScreen.password.newPlaceholder"),
      autoComplete: "new-password",
      value: pw.newPassword,
      onChange: pw.setNewPassword,
      error: pw.errors.password,
    },
    {
      id: "pw-confirm",
      label: t("parent.profileScreen.password.confirm"),
      placeholder: t("parent.profileScreen.password.confirmPlaceholder"),
      autoComplete: "new-password",
      value: pw.confirmPassword,
      onChange: pw.setConfirmPassword,
      error: pw.errors.confirmPassword,
    },
  ];

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      className="space-y-4"
      aria-label={t("parent.profileScreen.password.formLabel")}
    >
      {fields.map((f) => (
        <EditField key={f.id} label={f.label} htmlFor={f.id} error={f.error}>
          <PasswordInput
            id={f.id}
            autoComplete={f.autoComplete}
            placeholder={f.placeholder}
            value={f.value}
            onChange={(e) => f.onChange(e.target.value)}
            className="h-11"
            aria-invalid={f.error ? true : undefined}
            aria-describedby={f.error ? `${f.id}-error` : undefined}
          />
        </EditField>
      ))}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" className="min-h-10" onClick={onCancel}>
          <X className="h-4 w-4" aria-hidden="true" />
          {t("parent.profileScreen.cancel")}
        </Button>
        <Button
          type="submit"
          id="parent-profile-update-password-btn"
          className="min-h-10"
          disabled={!pw.canSubmit}
          aria-busy={pw.isSubmitting || undefined}
        >
          {pw.isSubmitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <KeyRound className="h-4 w-4" aria-hidden="true" />
          )}
          {t("parent.profileScreen.password.update")}
        </Button>
      </div>
    </form>
  );
}
