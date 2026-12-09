import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";

import type { ThemePreference } from "@/stores/theme-store";

/**
 * Label + icon per Appearance option, shared by AppearanceSettingsCard (profile /
 * settings screens) and ThemeToggle (Super Admin topbar menu).
 */
export const APPEARANCE_OPTION_META: Record<
  ThemePreference,
  { label: string; description: string; icon: LucideIcon }
> = {
  light: { label: "Light", description: "Always use the light theme", icon: Sun },
  dark: { label: "Dark", description: "Always use the dark theme", icon: Moon },
  system: { label: "System", description: "Match this device's setting", icon: Monitor },
};
