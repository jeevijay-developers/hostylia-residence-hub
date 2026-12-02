import { useEffect, useRef, useState, type RefObject } from "react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ArrowLeft,
  ChevronRight,
  House,
  Layers,
  Menu,
  Search,
  LogOut,
  User,
  MessageSquare,
} from "lucide-react";

import { ProfileAvatarMenu } from "@/components/dashboard/ProfileAvatarMenu";
import { MessagesPanel } from "@/components/warden/MessagesPanel";
import { Button } from "@/components/ui/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useThemeStore, useAutoTheme } from "@/stores/theme-store";
import { EditProfileDialog, fetchOwnProfile } from "@/components/dashboard/EditProfileDialog";
import { SignOutDialog } from "@/components/dashboard/SignOutDialog";
import { useResolvedRole } from "@/lib/user-role";
import { BrandLockup } from "@/components/BrandLockup";
import { PropertySwitcher } from "@/components/dashboard/PropertySwitcher";
import { useAvatarUrl } from "@/lib/avatar";
import { cn } from "@/lib/utils";
import { isNavItemActive, type NavItem } from "@/lib/dashboard-nav";
import { useNavBadges } from "@/lib/nav-badges";
import { usePropertyStore } from "@/stores/property-store";
import { usePropertyByRouteParam } from "@/lib/admin-properties";
import { NavList } from "@/components/dashboard/NavList";
import { isStudentHomePath, studentRouteMeta } from "@/lib/student-route-titles";

interface TopbarProps {
  navItems?: NavItem[];
  showPropertySwitcher?: boolean;
  tenantId?: string | null;
  /** Hides the mobile hamburger/Sheet nav trigger — used when a role-specific mobile bottom nav replaces it. */
  hideMobileNavTrigger?: boolean;
  /** Extra permission-filtered links shown in the account dropdown between Profile and Sign out, below `lg` only. */
  mobileProfileMenuItems?: NavItem[];
  /** "All properties" link under the property switcher in the mobile nav sheet. */
  allPropertiesHref?: string;
}

const ROLE_LABEL: Record<string, string> = {
  HOSTEL_ADMIN: "Hostel Admin",
  ACCOUNTANT: "Accountant",
  WARDEN: "Warden",
  STUDENT: "Student",
  PARENT: "Parent",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Finance > Invoices" crumbs for roles whose pages are all in `navItems` (Hostel Admin). */
function sectionCrumbs(pathname: string, navItems: NavItem[], propertyName?: string | null) {
  const match = navItems
    .filter((i) => isNavItemActive(pathname, i.to))
    .sort((a, b) => b.to.length - a.to.length)[0];
  if (!match) return [];
  const crumbs: { label: string; to?: string }[] = [{ label: match.label, to: match.to }];
  const rest = pathname
    .slice(match.to.length)
    .split("/")
    .filter(Boolean)
    .filter((seg) => !UUID_RE.test(seg) && !/^\d+$/.test(seg));
  // A property's own pages: Properties › <name> › Rooms & beds / Edit.
  if (match.to === "/admin/properties" && rest.length > 0 && rest[0] !== "new") {
    const sub = rest[1];
    crumbs.push({
      label: propertyName ?? "Property",
      to: sub ? `/admin/properties/${rest[0]}` : undefined,
    });
    if (sub)
      crumbs.push({
        label:
          (
            {
              rooms: "Rooms & beds",
              students: "Students",
              residents: "Residents",
              finance: "Finance",
              attendance: "Attendance",
              complaints: "Complaints",
              notices: "Notices",
              staff: "Staff",
              structure: "Setup",
              edit: "Edit",
            } as Record<string, string>
          )[sub] ?? sub,
      });
    return crumbs;
  }
  const last = rest.at(-1);
  if (last) {
    const words = last === "new" ? "add new" : last.replace(/-/g, " ");
    crumbs.push({ label: words.charAt(0).toUpperCase() + words.slice(1) });
  }
  return crumbs;
}

export function Topbar({
  navItems = [],
  showPropertySwitcher,
  tenantId,
  hideMobileNavTrigger,
  mobileProfileMenuItems = [],
  allPropertiesHref,
}: TopbarProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const crumbs = pathname.split("/").filter(Boolean);
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const { data: ownProfile } = useQuery({
    queryKey: ["own-profile"],
    queryFn: fetchOwnProfile,
  });
  const displayName = ownProfile?.full_name || ownProfile?.preferred_name || "";
  const avatarInitial = displayName.trim()[0]?.toUpperCase() ?? "?";
  const avatarUrl = useAvatarUrl(ownProfile?.avatar_path);
  const { data: resolved } = useResolvedRole();
  const isAccountant = resolved?.role === "ACCOUNTANT";
  const isAdmin = resolved?.role === "HOSTEL_ADMIN";

  const isWarden = resolved?.role === "WARDEN";
  const isStudent = resolved?.role === "STUDENT";
  // On Student Home (below lg, where there is no sidebar) the header shows the
  // brand + "Student App" like the mobile mockup; the greeting itself lives in
  // the page so it renders exactly once.
  const isStudentHome = isStudent && isStudentHomePath(pathname);
  // Every other student screen: back button + screen title (from route
  // patterns, so record ids never show) instead of path crumbs.
  const studentMeta = isStudent && !isStudentHome ? studentRouteMeta(pathname) : null;
  // Student Profile: the bar has no fill of its own (the profile header's wash runs up behind
  // it, like the mockup). It stays sticky and picks up a frosted fill once the page scrolls,
  // so content never sits under bare icons.
  const isStudentProfile = isStudent && pathname.replace(/\/+$/, "") === "/student/profile";
  const headerRef = useRef<HTMLElement>(null);
  const isTopbarScrolled = useScrolledPast(8, isStudentProfile, headerRef);
  const floatingButtonClass = isStudentProfile
    ? "rounded-full border border-border/60 bg-card/80 shadow-sm backdrop-blur-sm hover:bg-card"
    : undefined;
  const isParent = resolved?.role === "PARENT";
  const isSuperAdmin = resolved?.role === "SUPER_ADMIN";
  // These 5 roles no longer get a manual theme toggle — their theme always
  // follows the OS/browser color-scheme preference (Super Admin and the
  // marketing site keep the existing manual toggle, untouched).
  const isAutoThemeRole = isAdmin || isAccountant || isWarden || isStudent || isParent;

  let profileHref: string | undefined = undefined;
  if (isAdmin) profileHref = "/admin/profile";
  else if (isAccountant) profileHref = "/accountant/profile";
  else if (isWarden) profileHref = "/warden/profile";
  else if (isStudent) profileHref = "/student/profile";
  else if (isParent) profileHref = "/parent/profile";

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  // Keeps stores/theme-store.ts's reactive `theme` (which BrandLockup's logo
  // asset swap reads) matching the OS preference for these 5 roles — the
  // pre-hydration THEME_INIT_SCRIPT in __root.tsx already applied the class
  // for first paint, this just syncs the store and reacts to a live OS
  // theme change while the app stays open.
  useAutoTheme(isAutoThemeRole);

  const isBrightHeaderRole = isStudent || isParent || isAccountant || isWarden;
  const activePropertyId = usePropertyStore((s) => s.activePropertyId);
  // Same query key as the Sidebar's, so this shares its cache (no extra requests).
  const navBadges = useNavBadges(
    navItems.some((i) => i.badge),
    tenantId ?? null,
    activePropertyId,
  );
  const propertySlug = isAdmin
    ? (/^\/admin\/properties\/([^/]+)/.exec(pathname)?.[1] ?? null)
    : null;
  // Shares the property page's own query (same key), so no extra request.
  const crumbProperty = usePropertyByRouteParam(
    propertySlug && propertySlug !== "new" ? decodeURIComponent(propertySlug) : null,
  );
  const adminCrumbs = isAdmin ? sectionCrumbs(pathname, navItems, crumbProperty.data?.name) : [];

  return (
    <header
      ref={headerRef}
      className={cn(
        "sticky top-0 z-20 flex h-16 shrink-0 items-center gap-4 px-4 backdrop-blur-md sm:px-6",
        isBrightHeaderRole ? "border-b border-transparent" : "border-b border-border/80",
        isBrightHeaderRole
          ? "bg-[linear-gradient(180deg,color-mix(in_srgb,var(--card)_92%,var(--primary)_8%)_0%,color-mix(in_srgb,var(--card)_80%,var(--background)_20%)_100%)]"
          : isAdmin
            ? "bg-card/85"
            : "bg-background/90",
        isStudentProfile &&
          cn(
            "transition-[background-color,border-color,backdrop-filter] duration-200",
            isTopbarScrolled
              ? "border-border/60 bg-background/80 backdrop-blur-md"
              : "border-transparent bg-transparent backdrop-blur-none",
          ),
      )}
    >
      {navItems.length > 0 && !hideMobileNavTrigger && (
        <Sheet open={navOpen} onOpenChange={setNavOpen}>
          <SheetTrigger asChild>
            <button
              type="button"
              aria-label="Open navigation menu"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          </SheetTrigger>
          <SheetContent side="left" className="flex w-72 flex-col p-0">
            <SheetHeader className="border-b border-border p-4 text-left">
              <SheetTitle className="sr-only">Navigation menu</SheetTitle>
              <BrandLockup variant="lockup" className="h-8" />
            </SheetHeader>
            {showPropertySwitcher ? (
              <div className="space-y-2 border-b border-border p-3">
                <PropertySwitcher tenantId={tenantId ?? null} />
                {allPropertiesHref ? (
                  <Link
                    to={allPropertiesHref}
                    onClick={() => setNavOpen(false)}
                    className="flex items-center gap-2 rounded-lg border border-border/80 px-3 py-2 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted"
                  >
                    <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1">All properties</span>
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                  </Link>
                ) : null}
              </div>
            ) : null}
            <NavList
              items={navItems}
              pathname={pathname}
              badges={navBadges}
              onNavigate={() => setNavOpen(false)}
              className="flex-1 overflow-y-auto p-3 pl-4"
            />
          </SheetContent>
        </Sheet>
      )}
      {isStudentHome && (
        <Link
          to="/student/home"
          aria-label="Hostylia Student App home"
          className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
        >
          <BrandLockup variant="mark" className="h-9 shrink-0" isDecorative />
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-display text-lg font-bold tracking-tight text-primary">
              Hostylia
            </span>
            <span className="block truncate text-xs text-muted-foreground">Student App</span>
          </span>
        </Link>
      )}
      {studentMeta ? (
        <div className="-ml-2 flex min-w-0 flex-1 items-center gap-1">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={cn("h-10 w-10 shrink-0 rounded-full text-foreground", floatingButtonClass)}
          >
            <Link to={studentMeta.backTo} aria-label="Go back">
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </Link>
          </Button>
          <span
            aria-current="page"
            title={studentMeta.title}
            className="min-w-0 truncate text-base font-semibold text-foreground sm:text-lg"
          >
            {studentMeta.title}
          </span>
        </div>
      ) : (
        <nav
          aria-label="Breadcrumb"
          className={cn("min-w-0 flex-1 overflow-hidden", isStudentHome && "hidden lg:block")}
        >
          <ol className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
            {isAdmin && (
              <>
                <li className="flex shrink-0 items-center">
                  <Link
                    to="/admin/dashboard"
                    aria-label="Dashboard home"
                    className="grid h-8 w-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <House className="h-[18px] w-[18px]" />
                  </Link>
                </li>
                {adminCrumbs.map((c, i) => {
                  const isLast = i === adminCrumbs.length - 1;
                  return (
                    <li
                      key={c.label + "-" + i}
                      className={cn(
                        "flex min-w-0 items-center gap-1.5",
                        !isLast && "hidden sm:flex",
                      )}
                    >
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60" />
                      {isLast || !c.to ? (
                        <span
                          aria-current="page"
                          className="truncate text-base font-semibold text-foreground"
                        >
                          {c.label}
                        </span>
                      ) : (
                        <Link to={c.to} className="truncate hover:text-foreground">
                          {c.label}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </>
            )}
            {!isParent &&
              !isWarden &&
              !isAccountant &&
              !isAdmin &&
              crumbs.map((c, i) => {
                if (i === 0 && crumbs.length > 1) return null;

                const path = "/" + crumbs.slice(0, i + 1).join("/");
                const isLast = i === crumbs.length - 1;
                const isId = UUID_RE.test(c) || /^\d+$/.test(c);
                const label = isId ? c : c.replace(/-/g, " ");
                const isFirstVisible = i === 1 || crumbs.length === 1;
                const crumbClasses = cn(
                  "min-w-0 truncate",
                  isId
                    ? "max-w-[64px] sm:max-w-[110px]"
                    : "max-w-[140px] shrink sm:max-w-none sm:shrink-0",
                  isId ? "" : "capitalize",
                );
                return (
                  <li
                    key={path}
                    className={cn("flex min-w-0 items-center gap-1.5", !isLast && "hidden sm:flex")}
                  >
                    {!isFirstVisible && (
                      <span className="hidden shrink-0 text-muted-foreground/50 sm:inline">/</span>
                    )}
                    {isLast ? (
                      <span
                        className={cn(crumbClasses, "font-semibold text-foreground")}
                        title={label}
                      >
                        {label}
                      </span>
                    ) : (
                      <Link
                        to={path}
                        className={cn(crumbClasses, "hover:text-foreground")}
                        title={label}
                      >
                        {label}
                      </Link>
                    )}
                  </li>
                );
              })}
          </ol>
        </nav>
      )}

      {!isStudentHome && !isStudent && (
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="hidden items-center gap-2 rounded-lg border border-border/80 bg-muted/40 px-3 py-1.5 text-sm text-muted-foreground shadow-sm transition hover:border-primary/40 hover:bg-muted/70 hover:text-foreground md:flex md:w-72"
        >
          <Search className="h-4 w-4" />
          <span className="flex-1 text-left">Search…</span>
          <kbd className="rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-medium">
            Ctrl K
          </kbd>
        </button>
      )}

      <CommandDialog open={searchOpen} onOpenChange={setSearchOpen}>
        <CommandInput placeholder="Search pages…" />
        <CommandList>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandGroup heading="Pages">
            {navItems.map((item) => (
              <CommandItem
                key={item.to}
                value={item.label}
                onSelect={() => {
                  setSearchOpen(false);
                  navigate({ to: item.to });
                }}
              >
                <item.icon className="mr-2 h-4 w-4" />
                <span>{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      {!isAutoThemeRole && <ThemeToggle />}
      {/* Students get the bell too: notifications RLS limits rows to their own. */}
      <NotificationBell
        className={cn(
          (isWarden || isParent || isAccountant) && "-order-1 lg:order-0",
          floatingButtonClass,
        )}
      />
      {isWarden && <MessagesPanel />}
      {isParent && (
        <Button asChild variant="ghost" size="icon" className="min-h-10 min-w-10">
          <Link to="/parent/messages" aria-label="Messages">
            <MessageSquare className="h-4 w-4" />
          </Link>
        </Button>
      )}

      <div className="flex items-center gap-2">
        {isSuperAdmin && (
          <button
            type="button"
            aria-label="Log out"
            onClick={() => setSignOutOpen(true)}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <LogOut className="h-4 w-4" />
          </button>
        )}
        {isAdmin || isWarden || isStudent || isAccountant || isParent ? (
          <>
            {(isWarden || isAccountant) && (
              <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
                <SheetTrigger asChild>
                  <button
                    type="button"
                    aria-label="Open menu"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-foreground transition-colors hover:bg-muted lg:hidden"
                  >
                    <Menu className="h-6 w-6" />
                  </button>
                </SheetTrigger>
                <SheetContent side="right" className="flex w-72 flex-col p-0 lg:hidden">
                  <SheetHeader className="p-4 pb-2 text-left">
                    <SheetTitle className="sr-only">Menu</SheetTitle>
                  </SheetHeader>
                  <nav className="flex-1 space-y-1 overflow-y-auto px-3 pt-8">
                    <Link
                      to={isAccountant ? "/accountant/profile" : "/warden/profile"}
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium text-foreground transition hover:bg-muted"
                    >
                      <User className="h-4 w-4 shrink-0" />
                      <span className="truncate">Profile</span>
                    </Link>
                    {mobileProfileMenuItems.map((item) => (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium text-foreground transition hover:bg-muted"
                      >
                        <item.icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    ))}
                  </nav>
                  <div className="p-4">
                    <Button
                      type="button"
                      className="w-full"
                      onClick={() => {
                        setMenuOpen(false);
                        setSignOutOpen(true);
                      }}
                    >
                      <LogOut className="h-4 w-4" /> Sign out
                    </Button>
                  </div>
                </SheetContent>
              </Sheet>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Account menu"
                  className={cn(
                    isAdmin
                      ? "flex shrink-0 items-center gap-1 rounded-full p-0.5 pr-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                      : "relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15 text-sm font-semibold text-primary shadow-tone-glow ring-2 ring-primary/40 outline-none transition hover:ring-primary/60",
                    (isWarden || isAccountant) && "max-lg:hidden",
                  )}
                >
                  {isAdmin ? (
                    <>
                      <span className="grid h-9 w-9 place-items-center overflow-hidden rounded-full bg-primary/15 text-sm font-semibold text-primary ring-1 ring-primary/25">
                        {avatarUrl ? (
                          <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          avatarInitial
                        )}
                      </span>
                      <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    </>
                  ) : avatarUrl ? (
                    <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    avatarInitial
                  )}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-2xl p-1.5">
                <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2 font-normal">
                  <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15 text-sm font-semibold text-primary ring-1 ring-primary/25">
                    {avatarUrl ? (
                      <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      avatarInitial
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {displayName || "Your account"}
                    </span>
                    {ownProfile?.email ? (
                      <span
                        className="block truncate text-xs text-muted-foreground"
                        title={ownProfile.email}
                      >
                        {ownProfile.email}
                      </span>
                    ) : null}
                    {resolved?.role && ROLE_LABEL[resolved.role] ? (
                      <span className="mt-1 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                        {ROLE_LABEL[resolved.role]}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator className="my-1" />
                <DropdownMenuItem asChild className="gap-3 rounded-lg px-2 py-2">
                  <Link
                    to={
                      isAdmin
                        ? "/admin/profile"
                        : isWarden
                          ? "/warden/profile"
                          : isAccountant
                            ? "/accountant/profile"
                            : isParent
                              ? "/parent/profile"
                              : "/student/profile"
                    }
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                      <User className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">My profile</span>
                      <span className="block text-xs text-muted-foreground">
                        Personal details and photo
                      </span>
                    </span>
                  </Link>
                </DropdownMenuItem>
                {mobileProfileMenuItems.map((item) => (
                  <DropdownMenuItem
                    key={item.to}
                    asChild
                    className="gap-3 rounded-lg px-2 py-2 lg:hidden"
                  >
                    <Link to={item.to}>
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                        <item.icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-medium text-foreground">{item.label}</span>
                    </Link>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator className="my-1" />
                <DropdownMenuItem
                  onSelect={() => setSignOutOpen(true)}
                  className="gap-3 rounded-lg px-2 py-2 text-destructive focus:bg-destructive/10 focus:text-destructive"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-destructive/10 text-destructive">
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-sm font-medium">Sign out</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <ProfileAvatarMenu
            avatarUrl={avatarUrl}
            avatarInitial={avatarInitial}
            profileHref={profileHref}
            onProfileSelect={isSuperAdmin ? () => setEditProfileOpen(true) : undefined}
          />
        )}
      </div>

      {isSuperAdmin && (
        <EditProfileDialog open={editProfileOpen} onOpenChange={setEditProfileOpen} />
      )}
      <SignOutDialog
        open={signOutOpen}
        onOpenChange={setSignOutOpen}
        title={
          isAdmin || isWarden || isStudent || isAccountant || isParent ? "Sign out?" : undefined
        }
        confirmLabel={
          isAdmin || isWarden || isStudent || isAccountant || isParent ? "Sign out" : undefined
        }
      />
    </header>
  );
}

/**
 * True once the page has scrolled more than `threshold` px. Listens in the capture phase on the
 * document and only counts the page's own scroller: below lg that is the shell column that
 * contains the header; at lg it is the <main> next to it. Scrolling inside sheets, menus or
 * horizontal lists is ignored. Inactive (always false) when `isEnabled` is false.
 */
function useScrolledPast(
  threshold: number,
  isEnabled: boolean,
  headerRef: RefObject<HTMLElement | null>,
): boolean {
  const [isScrolled, setIsScrolled] = useState(false);
  useEffect(() => {
    if (!isEnabled) {
      setIsScrolled(false);
      return;
    }
    const onScroll = (e: Event) => {
      const target = e.target;
      const header = headerRef.current;
      if (target instanceof Element) {
        const isPageScroller =
          (header !== null && target.contains(header)) ||
          (target.tagName === "MAIN" && target.parentElement === header?.parentElement);
        if (!isPageScroller) return;
        setIsScrolled(target.scrollTop > threshold);
      } else {
        setIsScrolled((document.scrollingElement?.scrollTop ?? window.scrollY) > threshold);
      }
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [threshold, isEnabled, headerRef]);
  return isScrolled;
}
