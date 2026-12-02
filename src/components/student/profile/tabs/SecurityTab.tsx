import { AccountCard } from "../security/AccountCard";
import { ChangePasswordCard } from "../security/ChangePasswordCard";
import { SignOutCard } from "../security/SignOutCard";
import type { StudentProfileModel } from "../use-student-profile";

export interface SecurityTabProps {
  model: StudentProfileModel;
}

/**
 * "Security" tab (mockup 31 card style): the old "Account & Security" block
 * split into section cards — sign-in & account details (read-only), the
 * change-password form (`model.password`, unchanged flow) and sign out.
 */
export function SecurityTab({ model }: SecurityTabProps) {
  return (
    <>
      <AccountCard model={model} />
      <ChangePasswordCard model={model} />
      <SignOutCard />
    </>
  );
}
