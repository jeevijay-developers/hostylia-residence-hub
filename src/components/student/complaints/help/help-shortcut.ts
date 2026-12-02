import { toneSurfaceClasses, type StudentTone } from "@/components/student/ui";
import { cn } from "@/lib/utils";

/**
 * Classes for a tinted shortcut tile (the three tiles under the Hostel Help
 * banner). Applied to a Link or button by the caller so each keeps its own
 * typed navigation; pair with HelpShortcutTileBody.
 */
export function helpShortcutTileClasses(tone: StudentTone): string {
  return cn(
    "flex h-full min-h-[112px] w-full flex-col items-center justify-start gap-1.5 rounded-2xl border p-3 text-center transition-colors sm:min-h-[128px] sm:p-4",
    "hover:shadow-card-ambient focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    toneSurfaceClasses[tone],
  );
}
