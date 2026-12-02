import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { toneSoftClasses, type StudentTone } from "./tones";

export interface TonePillProps {
  tone?: StudentTone;
  /** Lucide icon shown before the text — required whenever the pill conveys a status. */
  icon?: LucideIcon;
  size?: "sm" | "md";
  className?: string;
  children: ReactNode;
}

/** Rounded-full tinted pill (captions such as "Your allocation", statuses such as "Approved"). */
export function TonePill({
  tone = "primary",
  icon: Icon,
  size = "sm",
  className,
  children,
}: TonePillProps) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full font-medium",
        size === "sm" ? "px-2.5 py-0.5 text-xs" : "px-3 py-1 text-sm",
        toneSoftClasses[tone],
        className,
      )}
    >
      {Icon ? (
        <Icon
          className={cn("shrink-0", size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4")}
          aria-hidden="true"
        />
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
