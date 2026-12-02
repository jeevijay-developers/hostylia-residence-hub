import type { LucideIcon } from "lucide-react";

import { toneTextClasses, type StudentTone } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export interface HelpShortcutTileBodyProps {
  icon: LucideIcon;
  tone: StudentTone;
  title: string;
  description: string;
}

/** Icon, title and one-line hint inside a shortcut tile. */
export function HelpShortcutTileBody({
  icon: Icon,
  tone,
  title,
  description,
}: HelpShortcutTileBodyProps) {
  return (
    <>
      <Icon className={cn("h-7 w-7 sm:h-8 sm:w-8", toneTextClasses[tone])} aria-hidden="true" />
      <span className="mt-1 text-sm font-semibold leading-tight text-foreground">{title}</span>
      <span className="line-clamp-3 text-xs leading-snug text-muted-foreground">{description}</span>
    </>
  );
}
