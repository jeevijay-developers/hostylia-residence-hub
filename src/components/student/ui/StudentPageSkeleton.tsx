import { parentColumnClasses, parentSplitClasses } from "@/components/parent/ui/parent-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Generic student page placeholder (used while the student layout's agreement /
 * KYC gates and the per-module permission guard resolve): a banner plus the
 * two-column split every student screen uses from `lg`, single column on phones.
 */
export function StudentPageSkeleton() {
  return (
    <div className={cn("mx-auto w-full max-w-6xl", parentSplitClasses)} aria-busy="true">
      <span className="sr-only" role="status">
        Loading…
      </span>
      <div className={parentColumnClasses.side}>
        <Skeleton className="h-36 w-full rounded-3xl" />
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 rounded-2xl sm:h-[108px]" />
          ))}
        </div>
      </div>
      <div className={parentColumnClasses.main}>
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    </div>
  );
}
