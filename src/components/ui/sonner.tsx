import type { CSSProperties } from "react";
import { Toaster as Sonner } from "sonner";

import { useThemeStore } from "@/stores/theme-store";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * Sonner injects its own unlayered stylesheet, which beats the Tailwind utilities below
 * (those live in `@layer utilities`), so the toast surface is really painted from
 * Sonner's `--normal-*` variables and its `theme`. Without a theme it stays on its light
 * palette (white toast, near-black text) in dark mode too. In dark mode the variables are
 * pointed at our tokens so toasts, their close button and description text follow the app
 * palette; light mode keeps Sonner's light palette unchanged.
 */
const DARK_TOAST_VARS = {
  "--normal-bg": "var(--background)",
  "--normal-bg-hover": "var(--accent)",
  "--normal-text": "var(--foreground)",
  "--normal-border": "var(--border)",
  "--normal-border-hover": "var(--input)",
} as CSSProperties;

const Toaster = ({ style, ...props }: ToasterProps) => {
  // Toasts only render on the client (the list is empty during SSR), so following the
  // applied theme here cannot cause a hydration mismatch.
  const theme = useThemeStore((s) => s.theme);
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      style={theme === "dark" ? { ...DARK_TOAST_VARS, ...style } : style}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:bg-card group-[.toaster]:dark:bg-background group-[.toaster]:text-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
          description: "group-[.toast]:text-muted-foreground",
          actionButton: "group-[.toast]:bg-primary group-[.toast]:text-primary-foreground",
          cancelButton: "group-[.toast]:bg-muted group-[.toast]:text-muted-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
