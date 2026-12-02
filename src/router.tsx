import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Two retries (1 s, then 2 s apart) instead of three: on a bad connection the page shows
        // its error + "Try again" in ~3 s rather than ~7 s. Offline, queries pause and resume
        // on reconnect instead of failing (the default "online" network mode).
        retry: 2,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Hovering / touching a link starts loading that page's code, so the click itself is
    // usually instant even on a slow connection. Data stays with TanStack Query (stale time 0
    // here means the router never serves its own cached loader data over the Query cache).
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });
  return router;
};
