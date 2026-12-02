import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";

/**
 * A thin bar along the top of the window while the router is moving to another page (loading
 * the page's code, running its guard). It waits 150 ms before showing, so fast navigations never
 * flash it, and is announced to screen readers as "Loading page".
 */
export function NavigationProgress() {
  const isNavigating = useRouterState({
    select: (s) => s.status === "pending" || s.isLoading,
  });
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isNavigating) {
      setIsVisible(false);
      return;
    }
    const t = window.setTimeout(() => setIsVisible(true), 150);
    return () => window.clearTimeout(t);
  }, [isNavigating]);

  if (!isVisible) return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      aria-busy="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 overflow-hidden bg-primary/15"
    >
      <div className="h-full w-2/5 animate-nav-progress rounded-full bg-primary motion-reduce:w-full motion-reduce:animate-pulse" />
    </div>
  );
}
