import { createContext, useContext, useMemo, type ReactNode } from "react";

/**
 * Per-shell page chrome settings read by the shared in-page title components
 * (`ModulePageHeader` / `FinancePageHeader`, `PageHeader`).
 *
 * `hideTitle`: the shell's top bar already shows the screen title (Warden),
 * so in-page headers render only an sr-only `<h1>` plus their actions row —
 * no icon tile, visible title or subtitle.
 *
 * With no provider the default is `{ hideTitle: false }`, i.e. exactly the
 * original output, so Admin / Accountant / Student pages are unchanged.
 */
export interface PageChrome {
  hideTitle: boolean;
}

const DEFAULT_CHROME: PageChrome = { hideTitle: false };

const PageChromeContext = createContext<PageChrome>(DEFAULT_CHROME);

export function PageChromeProvider({
  hideTitle,
  children,
}: {
  hideTitle: boolean;
  children: ReactNode;
}) {
  const value = useMemo<PageChrome>(() => ({ hideTitle }), [hideTitle]);
  return <PageChromeContext.Provider value={value}>{children}</PageChromeContext.Provider>;
}

export function usePageChrome(): PageChrome {
  return useContext(PageChromeContext);
}
