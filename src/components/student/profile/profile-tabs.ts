import { GraduationCap, IdCard, ShieldCheck, User, type LucideIcon } from "lucide-react";
import { z } from "zod";

export const PROFILE_TABS = ["personal", "academic", "kyc", "security"] as const;
export const profileTabSchema = z.enum(PROFILE_TABS);
export type ProfileTab = z.infer<typeof profileTabSchema>;
export const DEFAULT_PROFILE_TAB: ProfileTab = "personal";

/** `/student/profile?tab=…` — an unknown/garbled tab is dropped (default tab), never an error. */
export const profileSearchSchema = z.object({
  tab: profileTabSchema.optional().catch(undefined),
});

export const PROFILE_TAB_ITEMS: ReadonlyArray<{
  value: ProfileTab;
  label: string;
  icon: LucideIcon;
}> = [
  { value: "personal", label: "Personal Info", icon: User },
  { value: "academic", label: "Academic", icon: GraduationCap },
  { value: "kyc", label: "KYC", icon: IdCard },
  { value: "security", label: "Security", icon: ShieldCheck },
];
