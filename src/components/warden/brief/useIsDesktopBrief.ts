import { useSyncExternalStore } from "react";

/** Tailwind's `lg` breakpoint: the Daily Brief switches to its desktop columns here. */
const LG_QUERY = "(min-width: 1024px)";

function subscribe(onChange: () => void): () => void {
  const mql = window.matchMedia(LG_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

const getSnapshot = () => window.matchMedia(LG_QUERY).matches;
// The warden area is client-rendered (`ssr: false` on /_authenticated); phone-first otherwise.
const getServerSnapshot = () => false;

/**
 * True at `lg`+. Used where the Daily Brief renders a different component per layout and
 * CSS hiding would still mount (and fetch for) the hidden one.
 */
export function useIsDesktopBrief(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
