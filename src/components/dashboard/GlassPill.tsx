import type { HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

/**
 * Frosted "liquid glass" surface: a translucent card fill blurred over whatever scrolls
 * beneath it, a fine light edge and a soft ambient shadow. Semantic tokens only, so it
 * reads in light and dark. Users who ask the OS for less transparency get an opaque card.
 *
 * The light edge is a border, not a `ring-*`: the hand-written `.shadow-card-ambient`
 * rule in styles.css replaces the whole `box-shadow`, which would drop a ring. In dark
 * mode a card-coloured border is a dark line, so the edge switches to a faint foreground.
 */
export const GLASS_SURFACE_CLASS = cn(
  "border border-card/70 bg-card/60 shadow-card-ambient dark:border-foreground/10",
  "backdrop-blur-xl backdrop-saturate-150",
  "[@media(prefers-reduced-transparency:reduce)]:bg-card",
  "[@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none",
);

/**
 * The same glass recipe, applied only below `lg`, for controls that keep their own look
 * on desktop (the header search button). Kept beside GLASS_SURFACE_CLASS so the two
 * stay in step; Tailwind needs the literal class names, so it cannot be derived.
 */
export const GLASS_SURFACE_BELOW_LG_CLASS = cn(
  "max-lg:border-card/70 max-lg:bg-card/60 max-lg:shadow-card-ambient max-lg:dark:border-foreground/10",
  "max-lg:backdrop-blur-xl max-lg:backdrop-saturate-150",
  "max-lg:[@media(prefers-reduced-transparency:reduce)]:bg-card",
  "max-lg:[@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none",
);

interface GlassPillProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * At `lg`+ the pill drops its own box (`display: contents`), so its children sit
   * straight in the parent's layout exactly as if they were never wrapped.
   */
  isUnwrappedOnDesktop?: boolean;
}

/**
 * A content-sized, rounded glass pill that floats over the page. It takes pointer events
 * even when its container ignores them, so a transparent bar stays tappable between pills.
 */
export function GlassPill({ isUnwrappedOnDesktop = false, className, ...props }: GlassPillProps) {
  return (
    <div
      className={cn(
        GLASS_SURFACE_CLASS,
        "pointer-events-auto flex min-w-0 items-center rounded-full",
        isUnwrappedOnDesktop && "lg:contents",
        className,
      )}
      {...props}
    />
  );
}
