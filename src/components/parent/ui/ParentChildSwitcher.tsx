import { Check, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { softCardClasses } from "@/components/student/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";
import { ChildAvatar } from "./ChildAvatar";
import { childPlacementLine } from "./child-format";

export interface ParentChildSwitcherProps {
  /** All linked children. Renders nothing when there is one (or none). */
  childList: ParentChild[];
  selectedId: string;
  onSelect: (studentId: string) => void;
  className?: string;
}

/**
 * Compact child switcher: avatar, child name, room (only when
 * `can_view_room_allocation`), chevron. Only shown when more than one child
 * is linked. `ParentPageFrame` renders it already; use it directly only with
 * `ParentPageFrame hideSwitcher` (e.g. to place it inside a header).
 */
export function ParentChildSwitcher({
  childList,
  selectedId,
  onSelect,
  className,
}: ParentChildSwitcherProps) {
  const { t } = useTranslation();
  if (childList.length < 2) return null;
  const current = childList.find((c) => c.student_id === selectedId) ?? childList[0];
  const placement = childPlacementLine(current);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("parent.frame.switchChildLabel", { name: current.student_name })}
          className={cn(
            softCardClasses,
            "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <ChildAvatar child={current} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-foreground">
              {current.student_name}
            </span>
            {placement ? (
              <span className="block truncate text-xs text-muted-foreground">{placement}</span>
            ) : null}
          </span>
          <span className="hidden shrink-0 text-xs font-medium text-primary min-[360px]:inline">
            {t("parent.frame.switchChild")}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-(--radix-dropdown-menu-trigger-width) min-w-64 rounded-2xl p-1.5"
      >
        <DropdownMenuLabel className="px-2 text-xs font-medium text-muted-foreground">
          {t("parent.childSwitcher")}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={current.student_id} onValueChange={onSelect}>
          {childList.map((c) => {
            const line = childPlacementLine(c);
            const isSelected = c.student_id === current.student_id;
            return (
              <DropdownMenuRadioItem
                key={c.student_id}
                value={c.student_id}
                // Our own check on the right replaces the default left indicator.
                className="min-h-12 gap-3 rounded-lg py-2 pl-2 pr-2 [&>span:first-child]:hidden"
              >
                <ChildAvatar child={c} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {c.student_name}
                  </span>
                  {line ? (
                    <span className="block truncate text-xs text-muted-foreground">{line}</span>
                  ) : null}
                </span>
                {isSelected ? (
                  <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                ) : null}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
