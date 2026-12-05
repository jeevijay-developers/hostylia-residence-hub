import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import type { FinanceSection } from "@/lib/finance-access";
import { cn } from "@/lib/utils";

// Decorative accent per section (icon tile only — never used to signal a status).
const SECTION_TONE: Record<string, StudentTone> = {
  "fee-plans": "violet",
  invoices: "info",
  payments: "success",
  revenue: "primary",
  refunds: "warning",
};

// Literal class names (Tailwind can't see computed ones) for 1–5 tiles from lg up. From lg the
// tiles use the KPI-tile row layout (icon beside the text), which needs ~14rem, so 4–5 tiles
// only go into one row once the shell is wide enough. A lone tile keeps a 3-column slot rather
// than stretching across the page.
const LG_COLS = [
  "",
  "lg:grid-cols-3",
  "lg:grid-cols-2",
  "lg:grid-cols-3",
  "lg:grid-cols-2 xl:grid-cols-4",
  "lg:grid-cols-3 2xl:grid-cols-5",
];

/**
 * The Warden Finance landing's navigation: one tile per Finance sub-page this
 * Warden may open (already filtered by `wardenFinanceSections(can)`, i.e. the
 * exact permission key each destination route's guard enforces). Two-up on
 * phones (student-kit tiles); from lg the same links take the reference
 * KPI-tile look (FinanceKpiTile / FinanceQuickActionsCard: bordered card,
 * 48px primary icon tile beside the label). Renders nothing when no section
 * is permitted.
 */
export function WardenFinanceSections({ sections }: { sections: readonly FinanceSection[] }) {
  if (sections.length === 0) return null;
  return (
    <nav aria-labelledby="warden-finance-sections">
      <h2 id="warden-finance-sections" className="sr-only">
        Finance sections
      </h2>
      <ul
        className={cn(
          "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4",
          LG_COLS[sections.length] ?? "lg:grid-cols-3 2xl:grid-cols-5",
        )}
      >
        {sections.map((s, i) => (
          <li
            key={s.key}
            // An odd last tile spans the row on phones so the grid never ends ragged.
            className={cn(
              sections.length % 2 === 1 && i === sections.length - 1 && "col-span-2 sm:col-span-1",
            )}
          >
            <Link
              to={s.to}
              className={cn(
                softCardClasses,
                "group flex h-full min-h-[6.5rem] flex-col gap-3 p-4 transition-colors hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                "lg:min-h-0 lg:flex-row lg:items-center lg:gap-3.5 lg:border-border/80",
              )}
            >
              {/* Phones: student-kit tone tile with the chevron in the top-right corner. */}
              <span className="flex items-start justify-between gap-2 lg:hidden">
                <IconTile icon={s.icon} tone={SECTION_TONE[s.key] ?? "primary"} />
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden="true"
                />
              </span>
              {/* lg+: the reference KPI-tile icon (primary, 48px). */}
              <span
                className="hidden h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary lg:grid"
                aria-hidden="true"
              >
                <s.icon className="h-6 w-6" />
              </span>
              <span className="min-w-0 lg:flex-1">
                <span className="block text-sm font-semibold text-foreground">{s.label}</span>
                <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                  {s.description}
                </span>
              </span>
              <ChevronRight
                className="hidden h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground lg:block"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
