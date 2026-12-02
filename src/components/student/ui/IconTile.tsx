import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { toneSoftClasses, type StudentTone } from "./tones";

export type IconTileSize = "sm" | "md" | "lg";

const TILE_SIZE: Record<IconTileSize, string> = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-14 w-14",
};

const ICON_SIZE: Record<IconTileSize, string> = {
  sm: "h-4 w-4",
  md: "h-5 w-5",
  lg: "h-7 w-7",
};

export interface IconTileProps {
  icon: LucideIcon;
  tone?: StudentTone;
  size?: IconTileSize;
  /** "rounded" = soft square (default); "circle" = round badge (notice rows, banners). */
  shape?: "rounded" | "circle";
  className?: string;
}

/** Decorative tinted tile holding a Lucide icon (always aria-hidden; label it via adjacent text). */
export function IconTile({
  icon: Icon,
  tone = "primary",
  size = "md",
  shape = "rounded",
  className,
}: IconTileProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center",
        shape === "circle" ? "rounded-full" : "rounded-xl",
        TILE_SIZE[size],
        toneSoftClasses[tone],
        className,
      )}
    >
      <Icon className={ICON_SIZE[size]} />
    </span>
  );
}
