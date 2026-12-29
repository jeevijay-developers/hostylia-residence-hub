import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { ConnectionStatus } from "@/components/layout/ConnectionStatus";
import { NavigationProgress } from "@/components/layout/NavigationProgress";
import { THEME_STORAGE_KEY, useThemeSync } from "@/stores/theme-store";
import { Toaster } from "@/components/ui/sonner";
import { PUBLIC_EMAIL, PUBLIC_PHONE_DISPLAY, SITE_ORIGIN } from "@/lib/site";
// A used binding, not a bare `import "@/i18n"`: package.json declares
// "sideEffects": false, so production builds drop side-effect-only imports
// and the app would render raw keys ("auth.loginTitle").
import i18n from "@/i18n";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: ({ match }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Hostylia — Smart Residential Management" },
      {
        name: "description",
        content:
          "Hostylia is the smart residential operating system for hostels, boarding schools, student housing, PGs and co-living.",
      },
      { property: "og:title", content: "Hostylia — Smart Residential Management" },
      {
        property: "og:description",
        content:
          "Hostylia is the smart residential operating system for hostels, boarding schools, student housing, PGs and co-living.",
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Hostylia" },
      { name: "application-name", content: "Hostylia" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Hostylia — Smart Residential Management" },
      {
        name: "twitter:description",
        content:
          "Hostylia is the smart residential operating system for hostels, boarding schools, student housing, PGs and co-living.",
      },
      { property: "og:image", content: `${SITE_ORIGIN}/og.png` },
      { name: "twitter:image", content: `${SITE_ORIGIN}/og.png` },
      {
        "script:ld+json": {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              name: "Hostylia",
              url: SITE_ORIGIN,
              email: PUBLIC_EMAIL,
              telephone: PUBLIC_PHONE_DISPLAY,
              logo: `${SITE_ORIGIN}/favicon.png`,
            },
            {
              "@type": "WebSite",
              name: "Hostylia",
              url: SITE_ORIGIN,
              email: PUBLIC_EMAIL,
              telephone: PUBLIC_PHONE_DISPLAY,
            },
          ],
        },
      },
      ...(match.status === "notFound" || match._notFound
        ? [{ title: "Page not found — Hostylia" }, { name: "robots", content: "noindex" }]
        : []),
    ],
    links: [
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      {
        rel: "icon",
        href: "/favicon.png",
        type: "image/png",
        media: "(prefers-color-scheme: light)",
      },
      {
        rel: "icon",
        href: "/favicon-dark.png",
        type: "image/png",
        media: "(prefers-color-scheme: dark)",
      },
      // Web fonts are self-hosted via @font-face in styles.css (public/fonts/).
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// Applies the device's Appearance preference (stores/theme-store.ts: Light /
// Dark / System, default System) before first paint, on every route — the
// dashboards, auth pages and the marketing site all share the one `.dark`
// class on <html>, so they all follow the same preference. "System", or a
// missing / old-format value (v0 stored `{ theme }`, written by the old OS
// auto-follow), follows the OS/browser color-scheme, which is what every surface
// did before the preference existed. useThemeSync() in RootComponent then keeps
// the store in step and reacts to a live OS change while "System" is selected.
const THEME_INIT_SCRIPT = `
(function () {
  try {
    var preference = "system";
    var raw = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (raw) {
      var stored = JSON.parse(raw);
      var value = stored && stored.state && stored.state.preference;
      if (value === "light" || value === "dark" || value === "system") preference = value;
    }
    var isDark =
      preference === "dark" ||
      (preference === "system" &&
        !!window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    var root = document.documentElement;
    if (isDark) root.classList.add("dark");
    else root.classList.remove("dark");
    root.style.colorScheme = isDark ? "dark" : "light";
  } catch (e) {}
})();
`;

function RootShell({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: THEME_INIT_SCRIPT mutates this element's
    // class and color-scheme style before React hydrates, so they legitimately
    // differ between the SSR markup and the client's first paint.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Reads the persisted theme before first paint to avoid a light/dark flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function ScrollToTop() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
  }, [pathname]);
  return null;
}

// Routes that belong to the app (auth flow + authenticated shells) render
// WITHOUT the marketing chrome. Every route — app and marketing — follows the
// device's Appearance preference (THEME_INIT_SCRIPT above + useThemeSync() in
// RootComponent); this wrapper never forces a class itself.
const APP_ROUTE_PREFIXES = [
  "/login",
  "/signup",
  "/verify-otp",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/access-pending",
  "/post-login",
  "/403",
  "/apply",
  "/super-admin",
  "/admin",
  "/accountant",
  "/warden",
  "/student",
  "/parent",
];

function isAppRoute(pathname: string): boolean {
  return APP_ROUTE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// Every cached query (including Super-Admin-gated data) is tied to whichever
// identity fetched it. Supabase persists its session to localStorage shared
// across same-origin tabs, so if a different account signs in — in this tab
// or another one sharing that storage — the in-memory React Query cache can
// keep showing/serving data fetched under the *previous* identity even
// though every new server-function call now correctly re-authenticates as
// the new one (this is what makes a stale-looking "already loaded" screen
// coexist with a fresh mutation being correctly rejected). Clearing the
// cache whenever the authenticated user id changes — not just on explicit
// sign-out — closes that gap without touching any authorization check.
function useClearQueryCacheOnIdentityChange(queryClient: QueryClient) {
  const lastUserId = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    // The Supabase SDK is loaded on demand so it stays out of the entry bundle
    // every marketing visitor downloads. Subscribing a moment later misses
    // nothing: onAuthStateChange replays the current session (INITIAL_SESSION)
    // to every new subscriber.
    let isDisposed = false;
    let unsubscribe: (() => void) | undefined;
    void import("@/integrations/supabase/client").then(({ supabase }) => {
      if (isDisposed) return;
      const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
        const uid = session?.user?.id ?? null;
        if (event === "SIGNED_OUT") {
          queryClient.clear();
          lastUserId.current = null;
          return;
        }
        if (lastUserId.current !== undefined && uid !== lastUserId.current) {
          queryClient.clear();
        }
        lastUserId.current = uid;
      });
      unsubscribe = () => sub.subscription.unsubscribe();
    });
    return () => {
      isDisposed = true;
      unsubscribe?.();
    };
  }, [queryClient]);
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const appRoute = isAppRoute(pathname);
  useClearQueryCacheOnIdentityChange(queryClient);
  useThemeSync();

  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <ScrollToTop />
        <NavigationProgress />
        {appRoute ? <ConnectionStatus /> : null}
        {appRoute ? (
          <div className="flex min-h-screen flex-col bg-background text-foreground">
            <Outlet />
          </div>
        ) : (
          <div className="flex min-h-screen flex-col bg-background text-foreground">
            <SiteHeader />
            <main className="flex-1">
              <Outlet />
            </main>
            <SiteFooter />
          </div>
        )}
        <Toaster />
      </QueryClientProvider>
    </I18nextProvider>
  );
}
