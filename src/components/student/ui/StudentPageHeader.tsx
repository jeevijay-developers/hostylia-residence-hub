import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { IconTile } from "./IconTile";

export interface StudentPageHeaderProps {
  title: string;
  subtitle?: string;
  /** Leading icon tile (ignored when a back control is shown). */
  icon?: LucideIcon;
  /** Renders a back link to this route on the left. */
  backTo?: LinkProps["to"];
  /** Renders a back button on the left (used when there is no fixed parent route). */
  onBack?: () => void;
  /** Accessible label for the back control. */
  backLabel?: string;
  /** Right-aligned actions. The app shell already renders the avatar — never pass it here. */
  actions?: ReactNode;
  className?: string;
}

const BACK_CLASSES =
  "grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Student screen title row: back control or icon tile, title + subtitle, optional actions. */
export function StudentPageHeader({
  title,
  subtitle,
  icon,
  backTo,
  onBack,
  backLabel = "Go back",
  actions,
  className,
}: StudentPageHeaderProps) {
  let leading: ReactNode = null;
  if (backTo !== undefined) {
    leading = (
      <Link to={backTo} aria-label={backLabel} className={BACK_CLASSES}>
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
      </Link>
    );
  } else if (onBack) {
    leading = (
      <button type="button" onClick={onBack} aria-label={backLabel} className={BACK_CLASSES}>
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
      </button>
    );
  } else if (icon) {
    leading = <IconTile icon={icon} tone="primary" size="md" />;
  }

  return (
    <header className={cn("flex items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {leading}
        <div className="min-w-0">
          <h1 className="truncate font-display text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {title}
          </h1>
          {subtitle ? <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
