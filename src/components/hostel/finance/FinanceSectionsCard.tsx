import { Link } from "@tanstack/react-router";
import { ArrowUpRight, LayoutGrid } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { FinanceSection } from "@/lib/finance-access";
import { cn } from "@/lib/utils";

// Literal class names (Tailwind can't see computed ones) for 1–5 section tiles.
const LG_COLS = [
  "",
  "lg:grid-cols-2",
  "lg:grid-cols-2",
  "lg:grid-cols-3",
  "lg:grid-cols-4",
  "lg:grid-cols-5",
];

/**
 * Links to every Finance sub-page the caller may open (invoices, payments,
 * revenue & collections, refunds, fee plans) — the Finance landing page's
 * navigation, in the same card style as the rest of the workspace.
 */
export function FinanceSectionsCard({ sections }: { sections: readonly FinanceSection[] }) {
  if (sections.length === 0) return null;
  return (
    <Card className="rounded-2xl border-border/80 shadow-card-ambient">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2.5 text-base font-semibold">
          <LayoutGrid className="h-5 w-5 text-primary" aria-hidden="true" />
          Finance sections
        </CardTitle>
      </CardHeader>
      <CardContent>
        <nav aria-label="Finance sections">
          <ul
            className={cn(
              "grid grid-cols-1 gap-2.5 sm:grid-cols-2",
              LG_COLS[sections.length] ?? "lg:grid-cols-5",
            )}
          >
            {sections.map((s) => {
              const Icon = s.icon;
              return (
                <li key={s.key}>
                  <Link
                    to={s.to}
                    className="group flex h-full items-center gap-3 rounded-xl border border-border/80 bg-card p-3 transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {s.label}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {s.description}
                      </span>
                    </span>
                    <ArrowUpRight
                      className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </CardContent>
    </Card>
  );
}
