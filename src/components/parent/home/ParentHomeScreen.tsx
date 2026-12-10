import { useParentChild } from "@/components/parent/ParentPageFrame";
import { ChildHeaderCard, ParentChildSwitcher } from "@/components/parent/ui";
import { cn } from "@/lib/utils";
import { ParentHomeGreeting } from "./ParentHomeGreeting";
import { countParentHomeTiles } from "./home-tiles";
import { ParentHomeStatTiles } from "./ParentHomeStatTiles";
import { ParentNoticeBoard } from "./ParentNoticeBoard";
import { ParentQuickActions } from "./ParentQuickActions";

/**
 * Parent Home for the selected child: greeting, child switcher (only when
 * more than one child is linked — rendered here, next to the greeting, so the
 * route uses `ParentPageFrame hideSwitcher`), child header card, per-flag stat
 * tiles, quick actions and (when `can_view_notices`) the notice board.
 *
 * Phones keep one column in that order. From `lg` it is a three-column
 * dashboard in the same DOM order (so keyboard and screen-reader order match
 * the visual order): the child card beside the stat tiles, then quick actions
 * beside the notice board. A missing section lets its neighbour span the row.
 */
export function ParentHomeScreen() {
  const { child, children, setChildId } = useParentChild();
  const hasTiles = countParentHomeTiles(child) > 0;
  const hasNotices = child.can_view_notices;

  return (
    <div className="space-y-5 lg:space-y-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
        <ParentHomeGreeting childName={child.student_name} />
        <ParentChildSwitcher
          childList={children}
          selectedId={child.student_id}
          onSelect={setChildId}
          className="lg:w-80 lg:shrink-0"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-3 lg:gap-6">
        <ChildHeaderCard child={child} className={cn("h-full", !hasTiles && "lg:col-span-3")} />
        {hasTiles ? (
          <div className="lg:col-span-2">
            <ParentHomeStatTiles child={child} />
          </div>
        ) : null}

        <div className={cn(hasNotices ? "lg:col-span-1" : "lg:col-span-3")}>
          <ParentQuickActions child={child} isInSideColumn={hasNotices} />
        </div>
        {hasNotices ? (
          <div className="min-w-0 lg:col-span-2">
            <ParentNoticeBoard propertyId={child.property_id} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
