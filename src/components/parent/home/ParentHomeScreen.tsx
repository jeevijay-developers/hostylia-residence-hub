import { useParentChild } from "@/components/parent/ParentPageFrame";
import { ChildHeaderCard, ParentChildSwitcher } from "@/components/parent/ui";
import { ParentHomeGreeting } from "./ParentHomeGreeting";
import { ParentHomeStatTiles } from "./ParentHomeStatTiles";
import { ParentNoticeBoard } from "./ParentNoticeBoard";
import { ParentQuickActions } from "./ParentQuickActions";

/**
 * Parent Home for the selected child: greeting, child switcher (only when
 * more than one child is linked — rendered here, under the greeting, so the
 * route uses `ParentPageFrame hideSwitcher`), child header card, per-flag stat
 * tiles, quick actions and (when `can_view_notices`) the notice board.
 */
export function ParentHomeScreen() {
  const { child, children, setChildId } = useParentChild();

  return (
    <div className="space-y-5">
      <ParentHomeGreeting childName={child.student_name} />
      <ParentChildSwitcher
        childList={children}
        selectedId={child.student_id}
        onSelect={setChildId}
      />
      <ChildHeaderCard child={child} />
      <ParentHomeStatTiles child={child} />
      <ParentQuickActions child={child} />
      {child.can_view_notices ? <ParentNoticeBoard propertyId={child.property_id} /> : null}
    </div>
  );
}
