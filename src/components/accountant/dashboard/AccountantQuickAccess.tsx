import { useAccountantNav } from "@/components/accountant/ui";
import {
  QuickAccessPanel,
  type QuickAccessPanelProps,
} from "@/components/warden/brief/BriefQuickAccess";
import { cn } from "@/lib/utils";

/**
 * "Quick access" grid of the accountant's permitted secondary modules (the ones
 * not on the mobile bottom bar: Fee Plans, Deposit Ledger, Reports — each only
 * when granted). The same QuickAccessPanel as the Warden Daily Brief: on phones
 * a soft section where the old hamburger sheet's links were one tap away; on
 * desktop (`variant="card"`) a shadcn Card of shortcut tiles. Same filter as the
 * layout (useAccountantNav), so the two never drift apart. UX only — every route
 * keeps its StaffModuleGuard + RLS.
 */
export function AccountantQuickAccess({
  gridClassName,
  variant = "soft",
  ...props
}: Omit<QuickAccessPanelProps, "items" | "isLoading" | "skeletonCount">) {
  const { secondaryItems, isLoading } = useAccountantNav();
  return (
    <QuickAccessPanel
      {...props}
      variant={variant}
      items={secondaryItems}
      isLoading={isLoading}
      skeletonCount={variant === "card" ? 3 : 4}
      // Phones: 3 columns (like the warden's) so labels never break mid-word at 360px; tablets 4.
      gridClassName={cn(variant === "soft" && "sm:grid-cols-4", gridClassName)}
    />
  );
}
