import { useEffect } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/** What the user picked in Settings → Appearance. */
export type ThemePreference = "light" | "dark" | "system";
/** What is actually applied (the `.dark` class on <html>). */
export type ResolvedTheme = "light" | "dark";
/** @deprecated Use `ResolvedTheme`. Kept so existing imports keep compiling. */
export type Theme = ResolvedTheme;

export const THEME_PREFERENCES = [
  "light",
  "dark",
  "system",
] as const satisfies readonly ThemePreference[];

/**
 * localStorage key. Unchanged from the light/dark-only store so old values are
 * found and migrated (see `migrate` below) rather than orphaned. THEME_INIT_SCRIPT
 * in routes/__root.tsx reads the same key before first paint.
 */
export const THEME_STORAGE_KEY = "hostylia_theme";
/** Persisted shape version: 0 = `{ theme }` (old), 1 = `{ preference }`. */
export const THEME_STORAGE_VERSION = 1;

const DARK_QUERY = "(prefers-color-scheme: dark)";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "system") return systemPrefersDark() ? "dark" : "light";
  return preference;
}

function applyThemeClass(theme: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  // Native controls (scrollbars, date/time pickers, autofill) follow the theme too.
  root.style.colorScheme = theme;
}

/**
 * The class THEME_INIT_SCRIPT already put on <html> before first paint, so the
 * store's `theme` agrees with what is on screen from the first client render.
 * It is "dark" on the server, which cannot know the visitor's theme: anything a
 * server-rendered route (the marketing site, auth pages) renders must follow the
 * theme with `dark:` variants and never branch on `theme`/`preference` in render,
 * or hydration keeps the server's markup (see BrandLockup).
 */
function readAppliedTheme(): ResolvedTheme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

interface ThemeState {
  /** The user's choice; the only persisted field. Defaults to "system". */
  preference: ThemePreference;
  /** The applied theme, derived from `preference` (+ the OS while on "system"). */
  theme: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
  /** Re-resolves `preference` (e.g. after an OS change) and applies it. */
  syncTheme: () => void;
  /** Sets an explicit light/dark preference. */
  setTheme: (theme: ResolvedTheme) => void;
  /** Flips the applied theme and stores it as an explicit preference. */
  toggleTheme: () => void;
}

/**
 * Device-level appearance preference (Light / Dark / System), shared by every
 * surface on this origin — dashboards, auth pages and the marketing site all
 * render under the single `.dark` class on <html>, so one preference drives all
 * of them. "System" (the default) follows the OS/browser `prefers-color-scheme`
 * and reacts live to an OS change, which is exactly the behaviour every surface
 * had before this preference existed; nothing changes for a user until they
 * pick Light or Dark in Settings → Appearance (or the Super Admin topbar menu).
 *
 * Persisted per device in localStorage (not per account): the theme must be
 * applied before first paint, before any session or profile is available.
 */
export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => {
      const apply = (preference: ThemePreference) => {
        const theme = resolveTheme(preference);
        applyThemeClass(theme);
        set({ preference, theme });
      };
      return {
        preference: "system",
        theme: readAppliedTheme(),
        setPreference: (preference) => apply(preference),
        syncTheme: () => apply(get().preference),
        setTheme: (theme) => apply(theme),
        toggleTheme: () => apply(get().theme === "dark" ? "light" : "dark"),
      };
    },
    {
      name: THEME_STORAGE_KEY,
      version: THEME_STORAGE_VERSION,
      partialize: (state) => ({ preference: state.preference }),
      /**
       * v0 stored `{ theme: "light" | "dark" }`. For every role but Super Admin
       * (and on auth/marketing pages for everyone) that value was written by the
       * old OS auto-follow, so it is not a real choice — it maps to "system",
       * which keeps those users on exactly the behaviour they had. A Super Admin
       * who had used the old manual toggle also lands on "system" (the values
       * are indistinguishable) and can re-pick Light or Dark once.
       */
      migrate: (persisted, version) => {
        if (version >= THEME_STORAGE_VERSION && persisted && typeof persisted === "object") {
          const preference = (persisted as { preference?: unknown }).preference;
          if (isThemePreference(preference)) return { preference };
        }
        return { preference: "system" as ThemePreference };
      },
      merge: (persisted, current) => {
        const preference = (persisted as { preference?: unknown } | undefined)?.preference;
        return isThemePreference(preference) ? { ...current, preference } : current;
      },
      onRehydrateStorage: () => (state) => {
        state?.syncTheme();
      },
    },
  ),
);

let isSystemListenerAttached = false;

/**
 * Registers (once per page) the listeners that keep the applied theme current:
 * a live OS colour-scheme change (acted on only while "system" is selected) and
 * a preference change made in another tab of the same browser.
 */
function attachThemeListeners() {
  if (isSystemListenerAttached || typeof window === "undefined") return;
  isSystemListenerAttached = true;
  if (window.matchMedia) {
    window.matchMedia(DARK_QUERY).addEventListener("change", () => {
      if (useThemeStore.getState().preference === "system") useThemeStore.getState().syncTheme();
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY) void useThemeStore.persist.rehydrate();
  });
}

/**
 * Applies the stored preference and keeps it applied. Mounted once in the root
 * component (routes/__root.tsx) so it covers every route; calling it again
 * elsewhere is harmless (the listeners attach once, re-applying is idempotent).
 */
export function useThemeSync() {
  useEffect(() => {
    attachThemeListeners();
    useThemeStore.getState().syncTheme();
  }, []);
}

/**
 * @deprecated The theme now follows the user's Appearance preference (default
 * "system", i.e. the OS) everywhere; use `useThemeSync`. Kept as an alias so the
 * marketing header and auth layout keep working unchanged. The argument is ignored.
 */
export function useAutoTheme(_enabled?: boolean) {
  useThemeSync();
}
