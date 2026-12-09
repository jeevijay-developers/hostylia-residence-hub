import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { AlertCircle, RotateCw, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ParentChildSwitcher } from "@/components/parent/ui/ParentChildSwitcher";
import { ParentNotice, ParentPermissionNotice } from "@/components/parent/ui/ParentNotice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLinkedChildren, type ParentChild } from "@/lib/parent";
import { useResolvedRole } from "@/lib/user-role";
import { useParentChildStore } from "@/stores/parent-child-store";

interface Ctx {
  child: ParentChild;
  children: ParentChild[];
  userId: string;
  /** Selects (and persists, per parent user) a linked child by students.id. */
  setChildId: (id: string) => void;
}
const ParentChildContext = createContext<Ctx | null>(null);
export function useParentChild() {
  const c = useContext(ParentChildContext);
  if (!c) throw new Error("useParentChild must be used within ParentPageFrame");
  return c;
}

export type ParentPermission = keyof Pick<
  ParentChild,
  | "can_view_attendance"
  | "can_view_complaints"
  | "can_view_gate_events"
  | "can_pay_fees"
  | "can_view_child_profile"
  | "can_view_finance"
  | "can_view_notices"
  | "can_view_room_allocation"
  | "can_view_documents"
>;

/**
 * Selected child shared by every parent screen: persisted per parent user id
 * (see stores/parent-child-store.ts), validated against the RLS-gated linked
 * children list, falling back to the primary child, then the first. A stored
 * id that is no longer linked is ignored and cleared.
 */
function useSelectedChild(userId: string | null, list: ParentChild[], isLoaded: boolean) {
  const storedId = useParentChildStore((s) => (userId ? s.selectedByUser[userId] : undefined));
  const setSelectedChild = useParentChildStore((s) => s.setSelectedChild);
  const clearSelectedChild = useParentChildStore((s) => s.clearSelectedChild);

  const stored = storedId ? list.find((c) => c.student_id === storedId) : undefined;
  const current = stored ?? list.find((c) => c.is_primary) ?? list[0];

  useEffect(() => {
    if (userId && isLoaded && storedId && !stored) clearSelectedChild(userId);
  }, [userId, isLoaded, storedId, stored, clearSelectedChild]);

  const setChildId = useCallback(
    (id: string) => {
      // Only ever store an id from the linked list.
      if (userId && list.some((c) => c.student_id === id)) setSelectedChild(userId, id);
    },
    [userId, list, setSelectedChild],
  );

  return { current, setChildId };
}

/**
 * Common wrapper for parent pages: resolves linked children, renders a
 * compact switcher when more than one is linked, and provides the selected
 * child + userId via context (`useParentChild`). Renders a friendly
 * "not enabled" notice instead of `children` when `requirePermission` is off
 * for the selected child.
 */
export function ParentPageFrame({
  requirePermission,
  hideSwitcher = false,
  children,
}: {
  requirePermission?: ParentPermission;
  /** Hide the built-in switcher (render `ParentChildSwitcher` yourself, e.g. inside a header). */
  hideSwitcher?: boolean;
  children: (child: ParentChild) => ReactNode;
}) {
  const { t } = useTranslation();
  const roleQ = useResolvedRole();
  const userId = roleQ.data?.userId ?? null;
  const childrenQ = useLinkedChildren(userId);

  const list = useMemo(() => childrenQ.data ?? [], [childrenQ.data]);
  const { current, setChildId } = useSelectedChild(userId, list, childrenQ.isSuccess);

  // Hooks must run unconditionally on every render (including the loading
  // and empty-list renders below) so the hook count/order never changes
  // between a cold render (fresh page load) and a warm one (cached query
  // data) — otherwise React throws on the loading -> loaded transition.
  const ctx = useMemo<Ctx | null>(
    () => (current && userId ? { child: current, children: list, userId, setChildId } : null),
    [current, list, userId, setChildId],
  );

  if (roleQ.isLoading || childrenQ.isLoading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <Skeleton className="h-14 w-full rounded-2xl lg:max-w-sm" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]">
          <Skeleton className="h-40 w-full rounded-2xl lg:h-72" />
          <Skeleton className="hidden h-72 w-full rounded-2xl lg:block" />
        </div>
      </div>
    );
  }

  if (childrenQ.isError) {
    return (
      <ParentNotice
        icon={AlertCircle}
        tone="danger"
        title={t("parent.frame.loadErrorTitle")}
        body={t("parent.frame.loadErrorBody")}
        action={
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => void childrenQ.refetch()}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            {t("parent.frame.retry")}
          </Button>
        }
      />
    );
  }

  if (!ctx) {
    return (
      <ParentNotice
        icon={Users}
        title={t("parent.frame.noChildrenTitle")}
        body={t("parent.noChildren")}
      />
    );
  }

  const child = ctx.child;
  const permOk = !requirePermission || child[requirePermission];

  return (
    <ParentChildContext.Provider value={ctx}>
      <div className="space-y-5">
        {!hideSwitcher ? (
          <ParentChildSwitcher
            childList={list}
            selectedId={child.student_id}
            onSelect={setChildId}
            // A picker, not a banner: no full-width bar across the desktop frame.
            className="lg:max-w-sm"
          />
        ) : null}
        {permOk ? children(child) : <ParentPermissionNotice />}
      </div>
    </ParentChildContext.Provider>
  );
}
