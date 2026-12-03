import type { ReactNode } from "react";
import { ShieldOff, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { cn } from "@/lib/utils";

export interface ParentNoticeProps {
  icon: LucideIcon;
  title: string;
  body?: ReactNode;
  tone?: StudentTone;
  /** Optional action row (e.g. a "Try again" button). */
  action?: ReactNode;
  className?: string;
}

/** Friendly icon-tile notice card (empty / unavailable / error states on parent screens). */
export function ParentNotice({
  icon,
  title,
  body,
  tone = "muted",
  action,
  className,
}: ParentNoticeProps) {
  return (
    <div className={cn(softCardClasses, "flex items-start gap-3 p-4 sm:p-5", className)}>
      <IconTile icon={icon} tone={tone} size="md" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {body ? <p className="mt-1 text-sm text-muted-foreground">{body}</p> : null}
        {action ? <div className="mt-3">{action}</div> : null}
      </div>
    </div>
  );
}

/**
 * Shown instead of a section whose guardian permission flag is off. Never
 * render the gated data alongside it.
 */
export function ParentPermissionNotice({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <ParentNotice
      icon={ShieldOff}
      title={t("parent.frame.notEnabledTitle")}
      body={t("parent.frame.notEnabledBody")}
      className={className}
    />
  );
}
