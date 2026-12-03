import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { changePasswordSchema } from "@/schemas/auth";

/** Thrown when Zod validation fails; the field errors are shown inline, no toast. */
export const PASSWORD_NEEDS_FIX = "Please fix the highlighted fields";

function issuesToErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) {
  const fieldErrors: Record<string, string> = {};
  for (const issue of issues) {
    fieldErrors[String(issue.path[0])] = issue.message;
  }
  return fieldErrors;
}

/**
 * The parent's change-password flow, shared by the Password card on
 * /parent/profile and the standalone /parent/profile/change-password route.
 * Same flow as before: changePasswordSchema -> auth.getUser -> re-sign-in with
 * the current password -> auth.updateUser. The dashboard ChangePasswordForm
 * (admin / warden / accountant) is untouched.
 */
export function useParentPasswordChange({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  function reset() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setErrors({});
  }

  const changePassword = useMutation({
    mutationFn: async () => {
      const parsed = changePasswordSchema.safeParse({
        currentPassword,
        password: newPassword,
        confirmPassword,
      });
      if (!parsed.success) {
        setErrors(issuesToErrors(parsed.error.issues));
        throw new Error(PASSWORD_NEEDS_FIX);
      }
      setErrors({});
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData.user?.email) {
        throw new Error("Could not verify your account. Please sign in again.");
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: userData.user.email,
        password: parsed.data.currentPassword,
      });
      if (signInErr) {
        setErrors({ currentPassword: "Current password is incorrect" });
        throw new Error("Current password is incorrect");
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });
      if (updateErr) {
        throw updateErr;
      }
    },
    onSuccess: () => {
      toast.success("Password changed successfully");
      reset();
      onSuccessRef.current?.();
    },
    onError: (e) => {
      const msg = e instanceof Error ? e.message : "Could not change password";
      if (msg !== PASSWORD_NEEDS_FIX) toast.error(msg);
    },
  });

  return {
    currentPassword,
    newPassword,
    confirmPassword,
    setCurrentPassword,
    setNewPassword,
    setConfirmPassword,
    errors,
    isSubmitting: changePassword.isPending,
    canSubmit: !changePassword.isPending && !!currentPassword && !!newPassword && !!confirmPassword,
    submit: () => changePassword.mutate(),
    reset,
  };
}

export type ParentPasswordChange = ReturnType<typeof useParentPasswordChange>;
