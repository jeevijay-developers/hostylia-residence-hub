import { createFileRoute } from "@tanstack/react-router";

import { StudentModuleGuard } from "@/components/dashboard/RoleGuard";
import { StudentProfileScreen } from "@/components/student/profile/StudentProfileScreen";
import {
  DEFAULT_PROFILE_TAB,
  profileSearchSchema,
  type ProfileTab,
} from "@/components/student/profile/profile-tabs";

export const Route = createFileRoute("/_authenticated/student/profile")({
  head: () => ({ meta: [{ title: "My Profile — Hostylia" }] }),
  /** `?tab=personal|academic|kyc|security` — deep-linkable; unknown values fall back. */
  validateSearch: profileSearchSchema,
  component: StudentProfilePage,
});

function StudentProfilePage() {
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();

  return (
    <StudentModuleGuard module="profile">
      <StudentProfileScreen
        tab={tab ?? DEFAULT_PROFILE_TAB}
        onTabChange={(next: ProfileTab) =>
          void navigate({ search: (prev) => ({ ...prev, tab: next }), replace: true })
        }
      />
    </StudentModuleGuard>
  );
}
