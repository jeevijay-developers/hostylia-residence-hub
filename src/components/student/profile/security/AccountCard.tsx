import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Mail,
  RotateCw,
  ShieldCheck,
  UserCog,
} from "lucide-react";

import { TonePill } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ProfileSectionCard, type DataCellProps } from "../ProfileSectionCard";
import type { StudentProfileModel } from "../use-student-profile";

/**
 * "Sign-in & account" card — the old "Account & Security" rows, read-only:
 * Login Email, Last Login (auth user) and Account Status.
 *
 * The email cell shows the auth user's email — the address the student signs
 * in with, the one change-password re-authenticates against, and the one the
 * "Verified" pill (`email_confirmed_at`) describes. students.email is editable
 * in the Personal sheet and can differ, so it is only a fallback (e.g. phone-OTP
 * accounts, or the auth lookup failing), labelled plain "Email" and never
 * marked "Verified".
 */
export function AccountCard({ model }: { model: StudentProfileModel }) {
  const { account, identity } = model;
  const status = identity.statusPresentation;

  const lastLogin = account.isLoading ? (
    <>
      <Skeleton className="h-5 w-32" aria-hidden="true" />
      <span className="sr-only">Loading…</span>
    </>
  ) : account.isError ? (
    <span className="font-medium text-muted-foreground">Unavailable</span>
  ) : (
    account.lastLogin
  );

  // `||`, not `??`: GoTrue can return "" as the email of a phone-only user.
  const isLoginEmail = !!account.authEmail;
  const shownEmail = account.authEmail || account.email;

  const emailValue = account.isLoading ? (
    <>
      <Skeleton className="h-5 w-40" aria-hidden="true" />
      <span className="sr-only">Loading…</span>
    </>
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

  const cells: DataCellProps[] = [
    {
      icon: Mail,
      label: isLoginEmail || account.isLoading ? "Login Email" : "Email",
      value: emailValue,
      // Full row on phones (long emails), first column from `sm`.
      className: "col-span-2 sm:col-span-1",
    },
    { icon: Clock, label: "Last Login", value: lastLogin },
    {
      icon: ShieldCheck,
      label: "Account Status",
      value: (
        <TonePill tone={status.tone} icon={status.icon}>
          {status.label}
        </TonePill>
      ),
    },
  ];

  return (
    <ProfileSectionCard
      icon={UserCog}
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
