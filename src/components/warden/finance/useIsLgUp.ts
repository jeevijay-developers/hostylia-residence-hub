import { useSyncExternalStore } from "react";

/** Tailwind's `lg` breakpoint. */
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
 * True at `lg`+. For desktop-only blocks that fetch their own data (e.g. the Refunds KPI row):
 * CSS hiding would still mount them and run their queries on phones.
 */
export function useIsLgUp(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
