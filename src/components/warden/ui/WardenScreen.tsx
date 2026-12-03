import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface WardenScreenProps {
  /**
   * Screen name for the sr-only <h1> (the top bar shows the visible title).
   * Omit ONLY when the content already renders its own sr-only <h1> — i.e. it
   * contains a `ModulePageHeader` / `FinancePageHeader` / `PageHeader` with a
   * title, which emits one under the Warden layout's `PageChromeProvider` —
   * so the screen never has two <h1>s.
   */
  title?: string;
  /**
   * "default" = max-w-6xl column (most screens). "wide" = full shell width
   * (DesktopShell's own max-w-[1760px] cap) for wide boards/tables such as
   * Rooms & Beds or Room Allocation, where a 1152px cap would force extra
   * horizontal scrolling on large monitors.
   */
  width?: "default" | "wide";
  className?: string;
  children: ReactNode;
}

/**
 * Standard warden screen wrapper, like StudentScreen/ParentScreen: one sr-only
 * <h1> (no visible in-page title — the top bar shows it) and a centred
 * "mx-auto w-full max-w-6xl space-y-5" column (DesktopShell already pads).
 *
 * Why max-w-6xl and not the student/parent max-w-3xl: warden screens are
 * data-heavy (KPI rows, multi-column tables, filter bars, side-by-side cards).
 * 1152px fits a 6-up KPI row and a two-column layout next to the lg sidebar
 * without stretching line lengths on very wide monitors, while staying a
 * single comfortable column on phones (the cap never applies below ~1200px).
 */
export function WardenScreen({ title, width = "default", className, children }: WardenScreenProps) {
  return (
    <div
      className={cn(
        "mx-auto w-full space-y-5",
        width === "default" ? "max-w-6xl" : "max-w-none",
        className,
      )}
    >
      {title ? <h1 className="sr-only">{title}</h1> : null}
      {children}
    </div>
  );
}
