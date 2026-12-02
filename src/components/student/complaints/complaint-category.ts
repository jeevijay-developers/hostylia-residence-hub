import {
  BedDouble,
  Brush,
  Ellipsis,
  LayoutGrid,
  ShieldCheck,
  Thermometer,
  Utensils,
  WashingMachine,
  Wifi,
  Droplet,
  Zap,
  type LucideIcon,
} from "lucide-react";

import type { StudentTone } from "@/components/student/ui";

export interface CategoryVisual {
  icon: LucideIcon;
  tone: StudentTone;
}

/**
 * Keyword -> visual map. Categories are per property and admins can add their
 * own, so the icon is picked from the name (first match wins) with a fallback.
 * Order matters: more specific keywords come first.
 */
const CATEGORY_RULES: ReadonlyArray<{ pattern: RegExp; visual: CategoryVisual }> = [
  { pattern: /wi-?fi|internet|network/i, visual: { icon: Wifi, tone: "info" } },
  { pattern: /electr|power|light/i, visual: { icon: Zap, tone: "warning" } },
  {
    pattern: /plumb|water|tap|geyser|wash ?room|bath|toilet/i,
    visual: { icon: Droplet, tone: "info" },
  },
  { pattern: /laundry|wash/i, visual: { icon: WashingMachine, tone: "info" } },
  { pattern: /clean|house|hygiene|pest/i, visual: { icon: Brush, tone: "violet" } },
  { pattern: /furnit|room|bed/i, visual: { icon: BedDouble, tone: "primary" } },
  { pattern: /mess|food|meal/i, visual: { icon: Utensils, tone: "warning" } },
  { pattern: /secur|safety|lock/i, visual: { icon: ShieldCheck, tone: "danger" } },
  { pattern: /\bac\b|air ?con|cool|heat|temperat/i, visual: { icon: Thermometer, tone: "info" } },
  { pattern: /other|misc|general/i, visual: { icon: Ellipsis, tone: "muted" } },
];

const FALLBACK_VISUAL: CategoryVisual = { icon: LayoutGrid, tone: "primary" };

/** Icon + tone for a category name (null/unknown -> LayoutGrid / primary). */
export function categoryVisual(name: string | null | undefined): CategoryVisual {
  const n = name?.trim();
  if (!n) return FALLBACK_VISUAL;
  return CATEGORY_RULES.find((r) => r.pattern.test(n))?.visual ?? FALLBACK_VISUAL;
}

function plural(n: number, unit: string): string {
  const rounded = Math.round(n * 10) / 10;
  return `${rounded} ${unit}${rounded === 1 ? "" : "s"}`;
}

/** Category SLA for display: 45 -> "45 minutes", 240 -> "4 hours", 1440 -> "1 day", 2160 -> "1.5 days". */
export function formatSla(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) return "—";
  if (minutes < 60) return plural(Math.round(minutes), "minute");
  if (minutes < 24 * 60) return plural(minutes / 60, "hour");
  return plural(minutes / (24 * 60), "day");
}
