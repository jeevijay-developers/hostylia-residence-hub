import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface ParentScreenProps {
  /** Screen name for the sr-only <h1> (the top bar shows the visible title). */
  title: string;
  /**
   * "default" = max-w-6xl column, the same frame as the warden/accountant
   * screens and the student Home: parent screens lay their sections out in two
   * columns from `lg` (see `parentSplitClasses` in ./parent-layout). "narrow" = max-w-3xl, only
   * for single-form screens (change password, edit profile) where a wide
   * column would just stretch the inputs.
   */
  width?: "default" | "narrow";
  className?: string;
  children: ReactNode;
}

/**
 * Standard parent screen wrapper: one sr-only <h1> (no visible in-page title —
 * the top bar shows it) and a centred "mx-auto w-full space-y-5" column
 * (DesktopShell already pads). Phones get one comfortable column either way;
 * the width cap only applies on desktop.
 */
export function ParentScreen({ title, width = "default", className, children }: ParentScreenProps) {
  return (
    <div
      className={cn(
        "mx-auto w-full space-y-5",
        width === "default" ? "max-w-6xl" : "max-w-3xl",
        className,
      )}
    >
      <h1 className="sr-only">{title}</h1>
      {children}
    </div>
  );
}
