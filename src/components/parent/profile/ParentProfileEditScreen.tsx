import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Loader2, RotateCw, Save, UserX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { ParentNotice, ParentScreen } from "@/components/parent/ui";
import { EditField } from "@/components/student/profile/ProfileFormFields";
import { softCardClasses } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { supabase } from "@/integrations/supabase/client";
import { updateMyGuardianProfile } from "@/lib/guardian.functions";
import { useResolvedRole } from "@/lib/user-role";
import { cn } from "@/lib/utils";
import { displayIndianPhone } from "@/schemas/auth";
import { guardianSelfEditSchema } from "@/schemas/guardian";
import { ParentReadOnlyPhoneField } from "./ParentReadOnlyPhoneField";
import { NEEDS_FIX } from "./use-parent-profile";

/**
 * /parent/profile/edit — the standalone name + email editor. Logic unchanged:
 * ["own-guardian", userId] query, guardianSelfEditSchema validation, the
 * `updateMyGuardianProfile` server function, invalidate + back to the profile.
 * (The profile screen's edit sheet covers the full field set.)
 */
export function ParentProfileEditScreen() {
  const { t } = useTranslation();
  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  // Role query failed, or finished without a signed-in user: error, not an endless skeleton.
  const isRoleFailed = roleQ.isError || (roleQ.isSuccess && !userId);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const updateProfileFn = useServerFn(updateMyGuardianProfile);

  const guardianQ = useQuery({
    queryKey: ["own-guardian", userId],
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return null;
      const { data, error } = await supabase
        .from("guardians")
        .select("*")
        .eq("profile_id", userId)
        .is("deleted_at", null)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");

  useEffect(() => {
    const g = guardianQ.data;
    if (!g) return;
    setFullName(g.full_name ?? "");
    setEmail(g.email ?? "");
  }, [guardianQ.data]);

  const save = useMutation({
    mutationFn: async () => {
      if (!guardianQ.data) throw new Error("Profile not loaded");
      const parsed = guardianSelfEditSchema.safeParse({ fullName, email });
      if (!parsed.success) {
        const fieldErrors: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          fieldErrors[String(issue.path[0])] = issue.message;
        }
        setErrors(fieldErrors);
        throw new Error(NEEDS_FIX);
      }
      setErrors({});
      await updateProfileFn({ data: parsed.data });
    },
    onSuccess: () => {
      toast.success("Profile updated");
      qc.invalidateQueries({ queryKey: ["own-guardian", userId] });
      void navigate({ to: "/parent/profile" });
    },
    onError: (e) => {
      if (e instanceof Error && e.message !== NEEDS_FIX) {
        toast.error(e.message);
      }
    },
  });

  // Same name as the top bar ("Edit Profile").
  const title = t("parent.profileScreen.editProfileTitle");

  if (!isRoleFailed && (!userId || guardianQ.isLoading)) {
    return (
      <ParentScreen title={title} width="narrow">
        <div className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")} aria-busy="true">
          <span className="sr-only" role="status">
            {t("parent.profileScreen.loading")}
          </span>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-11 w-full rounded-md" />
            </div>
          ))}
        </div>
      </ParentScreen>
    );
  }

  if (isRoleFailed || guardianQ.isError || !guardianQ.data) {
    const isError = isRoleFailed || guardianQ.isError;
    return (
      <ParentScreen title={title} width="narrow">
        <ParentNotice
          icon={isError ? AlertCircle : UserX}
          tone={isError ? "danger" : "muted"}
          title={
            isError
              ? t("parent.profileScreen.loadErrorTitle")
              : t("parent.profileScreen.missingTitle")
          }
          body={
            isError
              ? t("parent.profileScreen.loadErrorBody")
              : t("parent.profileScreen.missingBody")
          }
          action={
            isError ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={() => void (isRoleFailed ? roleQ.refetch() : guardianQ.refetch())}
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                {t("parent.frame.retry")}
              </Button>
            ) : undefined
          }
        />
      </ParentScreen>
    );
  }

  const phone = guardianQ.data.phone ? displayIndianPhone(guardianQ.data.phone) : "";

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!save.isPending && fullName.trim()) save.mutate();
  }

  return (
    <ParentScreen title={title} width="narrow">
      <form noValidate onSubmit={handleSubmit} className="space-y-4">
        <section className={cn(softCardClasses, "space-y-4 p-4 sm:p-5")}>
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-foreground">
              {t("parent.profileScreen.guardianDetails")}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t("parent.profileScreen.editDescription")}
            </p>
          </div>

          <EditField
            label={t("parent.profileScreen.fullName")}
            htmlFor="p-name"
            error={errors.fullName}
          >
            <Input
              id="p-name"
              className="h-11"
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              aria-invalid={errors.fullName ? true : undefined}
              aria-describedby={errors.fullName ? "p-name-error" : undefined}
            />
          </EditField>

          <ParentReadOnlyPhoneField phone={phone || null} />

          <EditField label={t("parent.profileScreen.email")} htmlFor="p-email" error={errors.email}>
            <Input
              id="p-email"
              type="email"
              autoComplete="email"
              className="h-11"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? "p-email-error" : undefined}
            />
          </EditField>
        </section>

        <div className="flex justify-end">
          <Button
            type="submit"
            className="min-h-10 w-full sm:w-auto"
            disabled={save.isPending || !fullName.trim()}
          >
            {save.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            {t("parent.profileScreen.save")}
          </Button>
        </div>
      </form>
    </ParentScreen>
  );
}
