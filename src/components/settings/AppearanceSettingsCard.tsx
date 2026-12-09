import { useId } from "react";
import { Check, Palette } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { APPEARANCE_OPTION_META } from "./appearance-options";
import { THEME_PREFERENCES, isThemePreference, useThemeStore } from "@/stores/theme-store";

export interface AppearancePreferenceOptionsProps {
  /** Id of the element that names the group (e.g. a card title). */
  labelledBy?: string;
  className?: string;
}

/**
 * The Light / Dark / System picker on its own — three radio tiles plus a line
 * saying what is applied right now. Saves on change (per device, see
 * stores/theme-store.ts). Used by AppearanceSettingsCard and anywhere a screen
 * needs the control without the card chrome (Super Admin's profile dialog).
 */
export function AppearancePreferenceOptions({
  labelledBy,
  className,
}: AppearancePreferenceOptionsProps) {
  const baseId = useId();
  const preference = useThemeStore((s) => s.preference);
  const theme = useThemeStore((s) => s.theme);
  const setPreference = useThemeStore((s) => s.setPreference);

  const appliedLabel = theme === "dark" ? "dark" : "light";
  const hint =
    preference === "system"
      ? `Following this device's setting, which is ${appliedLabel} right now.`
      : `Hostylia stays ${appliedLabel} on this device, whatever its setting.`;

  return (
    <div className={cn("space-y-3", className)}>
      <RadioGroup
        value={preference}
        onValueChange={(value) => {
          if (isThemePreference(value)) setPreference(value);
        }}
        aria-labelledby={labelledBy}
        aria-describedby={`${baseId}-hint`}
        className="grid grid-cols-3 gap-2 sm:gap-3"
      >
        {THEME_PREFERENCES.map((option) => {
          const meta = APPEARANCE_OPTION_META[option];
          const Icon = meta.icon;
          const isSelected = preference === option;
          const itemId = `${baseId}-${option}`;
          return (
            <Label
              key={option}
              htmlFor={itemId}
              className={cn(
                "relative flex cursor-pointer flex-col items-center gap-2 rounded-xl border px-2 py-3 text-center transition-colors",
                "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
                isSelected
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border/70 bg-card text-foreground hover:bg-muted/60",
              )}
            >
              {/* Visually hidden but focusable: the whole tile is the hit area and
                  shows focus (ring above) and selection (border + check icon). */}
              <RadioGroupItem
                value={option}
                id={itemId}
                aria-describedby={`${itemId}-desc`}
                className="sr-only"
              />
              <span
                className={cn(
                  "grid h-9 w-9 place-items-center rounded-lg",
                  isSelected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="text-sm font-medium leading-none">{meta.label}</span>
              <span id={`${itemId}-desc`} className="sr-only">
                {meta.description}
              </span>
              {isSelected ? (
                <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Check className="h-3 w-3" aria-hidden="true" />
                </span>
              ) : null}
            </Label>
          );
        })}
      </RadioGroup>
      <p id={`${baseId}-hint`} className="text-xs text-muted-foreground" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}

export interface AppearanceSettingsCardProps {
  className?: string;
}

/**
 * "Appearance" settings card (Light / Dark / System) for every signed-in role's
 * profile / settings screen. Same card shape as NotificationPreferencesCard so
 * the two sit together. The choice is stored on this device only and applies to
 * every Hostylia screen opened in this browser.
 */
export function AppearanceSettingsCard({ className }: AppearanceSettingsCardProps) {
  const titleId = useId();
  return (
    <Card
      className={cn("rounded-2xl border-border/80 py-0 shadow-card-ambient", className)}
      aria-labelledby={titleId}
    >
      <CardHeader className="flex-row items-start gap-2.5 space-y-0 px-5 pt-5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <Palette className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <CardTitle id={titleId} className="text-sm font-semibold">
            Appearance
          </CardTitle>
          <CardDescription className="mt-0.5 text-xs">
            Choose a light or dark look for your dashboard on this device.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-5 pb-5">
        <AppearancePreferenceOptions labelledBy={titleId} />
      </CardContent>
    </Card>
  );
}
