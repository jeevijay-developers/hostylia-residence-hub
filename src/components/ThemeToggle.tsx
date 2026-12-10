import { Moon, Sun } from "lucide-react";

import { APPEARANCE_OPTION_META } from "@/components/settings/appearance-options";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { THEME_PREFERENCES, isThemePreference, useThemeStore } from "@/stores/theme-store";

/**
 * Compact Appearance control (Light / Dark / System) for a topbar — the same
 * device-level preference as Settings → Appearance (AppearanceSettingsCard),
 * shown as an icon button that opens a radio menu. The icon reflects the theme
 * applied right now (sun in light, moon in dark).
 */
export function ThemeToggle({ className }: { className?: string }) {
  const preference = useThemeStore((s) => s.preference);
  const theme = useThemeStore((s) => s.theme);
  const setPreference = useThemeStore((s) => s.setPreference);
  const TriggerIcon = theme === "dark" ? Moon : Sun;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={className}
          aria-label={`Appearance: ${APPEARANCE_OPTION_META[preference].label}`}
          title="Appearance"
        >
          <TriggerIcon className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel className="text-xs font-semibold text-muted-foreground">
          Appearance
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(value) => {
            if (isThemePreference(value)) setPreference(value);
          }}
        >
          {THEME_PREFERENCES.map((option) => {
            const meta = APPEARANCE_OPTION_META[option];
            const Icon = meta.icon;
            return (
              <DropdownMenuRadioItem key={option} value={option} className="gap-2">
                <Icon
                  className={cn(
                    "h-4 w-4",
                    preference === option ? "text-primary" : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                {meta.label}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
