import type { ReactNode } from "react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { cn } from "@/lib/utils";

export type SectionTitleAction =
  | { label: string; to: LinkProps["to"]; onClick?: never }
  | { label: string; onClick: () => void; to?: never };

export interface SectionTitleProps {
  title: ReactNode;
  /** Trailing "See all ->" style link or button. */
  action?: SectionTitleAction;
  /** Left teal accent bar (Home sections). Defaults to true. */
  hasAccent?: boolean;
  as?: "h2" | "h3";
  /** id for the heading, so a section can use aria-labelledby. */
  id?: string;
  className?: string;
}

// 40px-tall hit area; the negative margins cancel the extra height/padding so the
// row keeps the heading's line height and the text stays flush right.
const ACTION_CLASSES =
  "-my-1.5 -mr-2 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Section heading with a left accent bar and an optional "See all" action on the right. */
export function SectionTitle({
  title,
  action,
  hasAccent = true,
  as: Heading = "h2",
  id,
  className,
}: SectionTitleProps) {
  const actionContent = action ? (
    <>
      {action.label}
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </>
  ) : null;

  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <Heading
        id={id}
        className="flex min-w-0 items-center gap-2.5 font-display text-lg font-bold tracking-tight text-foreground"
      >
        {hasAccent ? (
          <span aria-hidden="true" className="h-5 w-1 shrink-0 rounded-full bg-primary" />
        ) : null}
        <span className="truncate">{title}</span>
      </Heading>
      {action?.to !== undefined ? (
        <Link to={action.to} className={ACTION_CLASSES}>
          {actionContent}
        </Link>
      ) : action?.onClick ? (
        <button type="button" onClick={action.onClick} className={ACTION_CLASSES}>
          {actionContent}
        </button>
      ) : null}
    </div>
  );
}
