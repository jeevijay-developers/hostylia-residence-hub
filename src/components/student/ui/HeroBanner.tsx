import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { IconTile } from "./IconTile";
import {
  toneBlobClasses,
  toneSolidClasses,
  toneSurfaceClasses,
  toneTextClasses,
  type StudentTone,
} from "./tones";

export interface HeroBannerArtwork {
  src: string;
  /** Intrinsic pixel size — sets the aspect ratio up front so nothing shifts on load. */
  width: number;
  height: number;
  className?: string;
}

export interface HeroBannerProps {
  /** Main line: a heading ("Need to go out?") or a big figure (the total due). */
  title: ReactNode;
  description?: ReactNode;
  /** Small label above the title (e.g. "Total Due"). */
  eyebrow?: ReactNode;
  /** Leading icon badge (e.g. the check on the "Approved" details banner). */
  icon?: LucideIcon;
  /** Decorative illustration on the right — pass an aria-hidden SVG (see illustrations.tsx). */
  illustration?: ReactNode;
  /**
   * Decorative raster artwork (imported asset URL + intrinsic size) that bleeds
   * to the card's bottom-right edge. Takes precedence over `illustration`.
   * `className` is merged onto the <img> — e.g. a narrower width
   * ("w-2/5 sm:w-1/3") for a banner that also has a leading `icon`.
   */
  artwork?: HeroBannerArtwork;
  tone?: StudentTone;
  /** "solid" = filled tone card (Fees, Gate Pass); "soft" = tinted card (status banners). */
  variant?: "solid" | "soft";
  /** Thin vertical rule between the content and the illustration (Fees total-due card). */
  hasDivider?: boolean;
  titleAs?: "h1" | "h2" | "p";
  /** Extra content under the description (status pill, button). */
  children?: ReactNode;
  className?: string;
}

/**
 * Hero card for the top of a student screen. Solid fill uses the plain tone
 * token (never the reserved brand gradient) with faint currentColor circles
 * as decoration; the soft variant is a tinted status banner.
 */
export function HeroBanner({
  title,
  description,
  eyebrow,
  icon,
  illustration,
  artwork,
  tone = "primary",
  variant = "solid",
  hasDivider = false,
  titleAs: Title = "h2",
  children,
  className,
}: HeroBannerProps) {
  const isSolid = variant === "solid";
  const shapeClass = isSolid ? "bg-current opacity-10" : toneBlobClasses[tone];

  return (
    <section
      className={cn(
        "relative overflow-hidden rounded-3xl p-5 sm:p-6",
        isSolid
          ? cn(toneSolidClasses[tone], "shadow-card-ambient")
          : cn("border", toneSurfaceClasses[tone]),
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -bottom-20 -right-12 h-48 w-48 rounded-full",
          shapeClass,
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute -left-10 -top-14 h-32 w-32 rounded-full",
          shapeClass,
        )}
      />

      <div className="relative flex items-center gap-4">
        {icon ? (
          <IconTile
            icon={icon}
            tone={tone}
            size="lg"
            shape="circle"
            className={isSolid ? "bg-current/15 text-current" : undefined}
          />
        ) : null}

        <div className="min-w-0 flex-1">
          {eyebrow ? (
            <p
              className={cn(
                "text-sm font-medium",
                isSolid ? "opacity-85" : "text-muted-foreground",
              )}
            >
              {eyebrow}
            </p>
          ) : null}
          <Title
            className={cn(
              "font-display font-bold tracking-tight",
              eyebrow ? "mt-1 text-3xl sm:text-4xl" : "text-xl sm:text-2xl",
              !isSolid && toneTextClasses[tone],
            )}
          >
            {title}
          </Title>
          {description ? (
            <p className={cn("mt-1 text-sm", isSolid ? "opacity-90" : "text-muted-foreground")}>
              {description}
            </p>
          ) : null}
          {children ? <div className="mt-3">{children}</div> : null}
        </div>

        {artwork ? (
          // In flow (not absolute) so the text column always reserves its space and
          // can never sit on the art, and the card grows to the art's height so it
          // is never cropped or shrunk. The bottom/right negative margins cancel the
          // card padding so the art bleeds to those edges (clipped by the rounded
          // corner); -ml-2 tucks the asset's transparent left margin into the gap.
          // 60% of the content box on phones (~55% of the card incl. the bleed),
          // half from sm, capped at max-w-sm.
          <img
            src={artwork.src}
            alt=""
            aria-hidden="true"
            width={artwork.width}
            height={artwork.height}
            decoding="async"
            draggable={false}
            className={cn(
              "pointer-events-none -mb-5 -ml-2 -mr-5 h-auto w-[60%] max-w-sm shrink-0 select-none self-end object-contain object-right-bottom sm:-mb-6 sm:-mr-6 sm:w-1/2",
              artwork.className,
            )}
          />
        ) : illustration ? (
          <>
            {hasDivider ? (
              <span
                aria-hidden="true"
                className="hidden h-24 w-px shrink-0 bg-current opacity-20 min-[400px]:block"
              />
            ) : null}
            <div
              aria-hidden="true"
              // Hidden below 400px so a long amount never collides with it.
              className="hidden w-24 shrink-0 min-[400px]:block sm:w-32 lg:w-40"
            >
              {illustration}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
