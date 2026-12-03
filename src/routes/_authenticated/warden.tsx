import { createFileRoute, Outlet } from "@tanstack/react-router";
import { DesktopShell } from "@/components/dashboard/DesktopShell";
import { PageChromeProvider } from "@/components/dashboard/PageChromeContext";
import { StudentBottomNav } from "@/components/dashboard/StudentBottomNav";
import { useWardenNav } from "@/components/warden/ui/useWardenNav";
import type { NavItem } from "@/lib/dashboard-nav";

export const Route = createFileRoute("/_authenticated/warden")({
  head: () => ({ meta: [{ title: "Warden — Hostylia" }, { name: "robots", content: "noindex" }] }),
  component: WardenLayout,
});

const NO_MORE_ITEMS: NavItem[] = [];

function WardenLayout() {
  // Permission-filtered nav (sidebar, bottom bar, centre action, and the
  // secondary modules not on the bottom bar) — shared with the Daily Brief's
  // "Quick access" grid via useWardenNav / useWardenSecondaryNav.
  const { navItems, bottomItems, centerItem, secondaryItems } = useWardenNav();

  return (
    <DesktopShell
      allow={["WARDEN"]}
      navItems={navItems}
      // Below lg there is no hamburger: the secondary modules live in the
      // avatar menu's "Tools" group (Topbar) and the Daily Brief's Quick access.
      mobileProfileMenuItems={secondaryItems}
      hideMobileNavTrigger
      mobileHeaderScrollsWithContent
      mobileBottomNav={
        <StudentBottomNav items={bottomItems} centerItem={centerItem} moreItems={NO_MORE_ITEMS} />
      }
    >
      {/* The top bar shows every warden screen's title (back arrow + title, or
          the brand on Home), so in-page headers render sr-only titles only. */}
      <PageChromeProvider hideTitle>
        <Outlet />
      </PageChromeProvider>
    </DesktopShell>
  );
}
