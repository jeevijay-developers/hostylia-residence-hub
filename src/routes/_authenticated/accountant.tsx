import { createFileRoute, Outlet } from "@tanstack/react-router";
import { useEffect } from "react";
import { DesktopShell } from "@/components/dashboard/DesktopShell";
import { PageChromeProvider } from "@/components/dashboard/PageChromeContext";
import { StudentBottomNav } from "@/components/dashboard/StudentBottomNav";
import { useAccountantNav } from "@/components/accountant/ui/useAccountantNav";
import type { NavItem } from "@/lib/dashboard-nav";

const NO_MORE_ITEMS: NavItem[] = [];

function AccountantLayout() {
  // Lock html/body scroll while on the Accountant section so only the
  // DesktopShell's main content area scrolls; restore on unmount so other
  // (non-sidebar-locked) routes are unaffected.
  useEffect(() => {
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, []);

  // Permission-filtered nav (sidebar, bottom bar, centre action, and the
  // secondary modules not on the bottom bar) — shared with any in-page quick
  // access grid via useAccountantNav / useAccountantSecondaryNav.
  const { navItems, bottomItems, centerItem, secondaryItems } = useAccountantNav();

  return (
    <DesktopShell
      allow={["ACCOUNTANT"]}
      navItems={navItems}
      // Below lg there is no hamburger: the secondary modules live in the
      // avatar menu's "Tools" group (Topbar).
      mobileProfileMenuItems={secondaryItems}
      hideMobileNavTrigger
      mobileHeaderScrollsWithContent
      mobileBottomNav={
        <StudentBottomNav items={bottomItems} centerItem={centerItem} moreItems={NO_MORE_ITEMS} />
      }
    >
      {/* The top bar shows every accountant screen's title (back arrow + title,
          or the brand on the Dashboard), so in-page headers render sr-only
          titles only. */}
      <PageChromeProvider hideTitle>
        <Outlet />
      </PageChromeProvider>
    </DesktopShell>
  );
}

export const Route = createFileRoute("/_authenticated/accountant")({
  head: () => ({
    meta: [{ title: "Accountant — Hostylia" }, { name: "robots", content: "noindex" }],
  }),
  component: AccountantLayout,
});
