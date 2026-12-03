import type { ReactNode } from "react";

import { usePageChrome } from "./PageChromeContext";

interface PageHeaderProps {
  /** Omit to render only `actions` (no title/description row) — used where the
   * page/feature title + subtitle text is intentionally suppressed. */
  title?: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  const { hideTitle } = usePageChrome();
  if (hideTitle) {
    // The shell's top bar shows the title (Warden): one sr-only <h1> plus the
    // actions row only. A fragment, so nothing adds a gap in a space-y stack.
    if (!title && !actions) return null;
    return (
      <>
        {title ? <h1 className="sr-only">{title}</h1> : null}
        {actions ? (
          <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
        ) : null}
      </>
    );
  }
  if (!title && !description && !actions) return null;
  return (
    <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 sm:flex sm:items-center sm:justify-between">
      {title || description ? (
        <div className="min-w-0">
          {title ? (
            <h1 className="truncate font-display text-2xl font-semibold text-foreground sm:text-3xl">
              {title}
            </h1>
          ) : null}
          {description ? (
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
      ) : null}
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </header>
  );
}
