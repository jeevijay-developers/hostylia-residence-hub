import { WardenMessScreen } from "@/components/warden/mess/WardenMessScreen";

/**
 * /warden/mess and /accountant/mess (both routes render this, behind a
 * `mess_menus` StaffModuleGuard). The planner itself lives in
 * src/components/warden/mess/ — see WardenMessScreen.
 */
export function WardenMessPage() {
  return <WardenMessScreen />;
}
