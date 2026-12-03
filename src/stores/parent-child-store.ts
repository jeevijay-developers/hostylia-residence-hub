import { create } from "zustand";
import { persist } from "zustand/middleware";

interface ParentChildState {
  /**
   * Selected child (students.id) per signed-in parent (auth user id), so one
   * parent's choice never leaks to another account on the same device.
   * Holds ids only, never student data: the linked-children query (RLS-gated)
   * stays the source of truth and `ParentPageFrame` ignores/clears any id that
   * is no longer in it.
   */
  selectedByUser: Record<string, string>;
  setSelectedChild: (userId: string, studentId: string) => void;
  clearSelectedChild: (userId: string) => void;
}

/**
 * Cross-screen client-only state (CLAUDE.md: Zustand is allowed for this):
 * the parent's selected child survives navigation and reloads. A UI
 * preference only — never an authorization input.
 */
export const useParentChildStore = create<ParentChildState>()(
  persist(
    (set) => ({
      selectedByUser: {},
      setSelectedChild: (userId, studentId) =>
        set((s) =>
          s.selectedByUser[userId] === studentId
            ? s
            : { selectedByUser: { ...s.selectedByUser, [userId]: studentId } },
        ),
      clearSelectedChild: (userId) =>
        set((s) => {
          if (!(userId in s.selectedByUser)) return s;
          const next = { ...s.selectedByUser };
          delete next[userId];
          return { selectedByUser: next };
        }),
    }),
    { name: "hostylia.parent-selected-child" },
  ),
);
