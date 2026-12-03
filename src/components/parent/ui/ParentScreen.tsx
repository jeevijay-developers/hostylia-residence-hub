import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface ParentScreenProps {
  /** Screen name for the sr-only <h1> (the top bar shows the visible title). */
  title: string;
  className?: string;
  children: ReactNode;
}

/**
 * Standard parent screen wrapper, same as the student screens: one sr-only
 * <h1> (no visible in-page title — the top bar shows it) and the
 * "mx-auto w-full max-w-3xl space-y-5" column (DesktopShell already pads).
 */
export function ParentScreen({ title, className, children }: ParentScreenProps) {
  return (
    <div className={cn("mx-auto w-full max-w-3xl space-y-5", className)}>
      <h1 className="sr-only">{title}</h1>
      {children}
    </div>
  );
}
