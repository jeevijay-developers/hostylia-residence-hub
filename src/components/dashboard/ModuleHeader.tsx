import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { usePageChrome } from "./PageChromeContext";

/**
 * Page title row shared by every module page (Finance, Complaints, Notices,
 * Support, Staff, Reports, Settings). Same size and layout as the Attendance and
 * Room Allocation headers: icon tile, 28px display title, one-line subtitle,
 * actions on the right (wrapping under the title on small screens).
 *
 * Inside a `PageChromeProvider hideTitle` (Warden) it renders only an sr-only
 * <h1> plus the actions row — the top bar shows the visible title.
 */
export function ModulePageHeader({
  icon: Icon,
  title,
  description,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  const { hideTitle } = usePageChrome();
  if (hideTitle) {
    // The shell's top bar shows the title (Warden): keep one sr-only <h1> for
    // screen readers and only the actions row. A fragment, so the hidden title
    // never adds a gap inside the page's space-y stack.
    return (
      <>
        <h1 className="sr-only">{title}</h1>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2 empty:hidden sm:gap-3 lg:justify-end">
            {actions}
          </div>
        ) : null}
      </>
    );
  }
  return (
    <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary sm:h-14 sm:w-14">
          <Icon className="h-6 w-6 sm:h-7 sm:w-7" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">
            {title}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 sm:gap-3">{actions}</div> : null}
    </header>
  );
}

/** Card title row (icon + title + optional count + subtitle) used by module page cards. */
export function ModuleCardTitle({
  icon: Icon,
  title,
  description,
  count,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  count?: number | null;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
          <span className="truncate">{title}</span>
          {count != null ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
              {count.toLocaleString("en-IN")}
            </span>
          ) : null}
        </h2>
        {description ? (
          <p className="truncate text-xs text-muted-foreground sm:text-sm">{description}</p>
        ) : null}
      </div>
    </div>
  );
}
