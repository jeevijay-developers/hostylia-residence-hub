import { CreditCard, MessageSquare, MessageSquarePlus, UserRound } from "lucide-react";
import type { LinkProps } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { QuickActionGrid, QuickActionTile } from "@/components/student/ui";
import type { ParentChild } from "@/lib/parent";
import { cn } from "@/lib/utils";

const GRID_COLS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

/**
 * Home quick actions. "Pay fees" needs both `can_view_finance` (the Payments
 * screen is gated on it) and `can_pay_fees`; "Raise complaint" needs
 * `can_view_complaints` (the Complaints screen's gate) and
 * `can_create_complaints` (the form's gate). Columns match the tile count so
 * a hidden action never leaves an empty cell. In the narrow desktop side
 * column (`isInSideColumn`, beside the notice board) four actions become 2x2
 * so the labels keep one line.
 */
export function ParentQuickActions({
  child,
  isInSideColumn = false,
}: {
  child: ParentChild;
  isInSideColumn?: boolean;
}) {
  const { t } = useTranslation();
  const actions: Array<{ key: string; icon: LucideIcon; label: string; to: LinkProps["to"] }> = [
    {
      key: "messages",
      icon: MessageSquare,
      label: t("parent.home.actions.messages"),
      to: "/parent/messages",
    },
  ];
  if (child.can_view_finance && child.can_pay_fees) {
    actions.push({
      key: "pay",
      icon: CreditCard,
      label: t("parent.home.actions.payFees"),
      to: "/parent/payments",
    });
  }
  if (child.can_view_complaints && child.can_create_complaints) {
    actions.push({
      key: "complaint",
      icon: MessageSquarePlus,
      label: t("parent.home.actions.raiseComplaint"),
      to: "/parent/complaints",
    });
  }
  actions.push({
    key: "profile",
    icon: UserRound,
    label: t("parent.home.actions.profile"),
    to: "/parent/profile",
  });

  return (
    // One accessible name only: the group label (no extra sr-only heading that
    // would announce "Quick actions" twice).
    <QuickActionGrid
      label={t("parent.home.actions.title")}
      className={cn(
        GRID_COLS[actions.length],
        isInSideColumn && actions.length === 4 && "lg:grid-cols-2",
      )}
    >
      {actions.map((a, i) => (
        <QuickActionTile key={a.key} icon={a.icon} label={a.label} to={a.to} isActive={i === 0} />
      ))}
    </QuickActionGrid>
  );
}
