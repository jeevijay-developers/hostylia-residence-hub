import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export interface QuickActionGridProps {
  /** Accessible name for the group, e.g. "Fee actions". */
  label: string;
  children: ReactNode;
  className?: string;
}

/** 4-up row of QuickActionTile (Fees / Gate Pass action bar); stays 4 columns at every width. */
export function QuickActionGrid({ label, children, className }: QuickActionGridProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("grid grid-cols-4 gap-2 sm:gap-3", className)}
    >
      {children}
    </div>
  );
}

interface QuickActionTileBase {
  icon: LucideIcon;
  label: string;
  /** Visually emphasised tile (the first, primary action in the mockups). Not a "current page" marker. */
  isActive?: boolean;
  disabled?: boolean;
  /** Tooltip / extra hint, e.g. why the action is disabled. */
  title?: string;
  className?: string;
}

export type QuickActionTileProps = QuickActionTileBase &
  ({ to: LinkProps["to"]; onClick?: never } | { onClick: () => void; to?: never });

/** Square action tile: icon (in a tinted disc when active) above a one- or two-line label. */
export function QuickActionTile({
  icon: Icon,
  label,
  isActive = false,
  disabled = false,
  title,
  className,
  to,
  onClick,
}: QuickActionTileProps) {
  const classes = cn(
    "flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl border p-2 text-center text-xs font-medium leading-tight transition-colors sm:min-h-[108px] sm:text-sm",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    isActive
      ? "border-primary/30 bg-primary/10 text-primary"
      : "border-border/70 bg-card text-foreground shadow-card-ambient hover:border-primary/30 hover:bg-accent",
    disabled && "pointer-events-none cursor-not-allowed opacity-50",
    className,
  );

  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "grid h-10 w-10 place-items-center rounded-full text-primary sm:h-11 sm:w-11",
          isActive && "bg-primary/10",
        )}
      >
        <Icon className="h-5 w-5 sm:h-6 sm:w-6" />
      </span>
      <span className="line-clamp-2 break-words">{label}</span>
    </>
  );

  if (to !== undefined) {
    if (disabled) {
      return (
        <span role="link" aria-disabled="true" title={title} className={classes}>
          {content}
        </span>
      );
    }
    return (
      <Link to={to} title={title} className={classes}>
        {content}
      </Link>
    );
  }

  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className={classes}>
      {content}
    </button>
  );
}
