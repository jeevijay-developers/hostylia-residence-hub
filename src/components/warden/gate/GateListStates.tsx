import { CalendarClock, Search, X, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses } from "@/components/student/ui";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { WardenErrorState } from "@/components/warden/ui";
import { cn, getErrorMessage } from "@/lib/utils";

/** Card-shaped placeholders while a gate list loads. */
export function GateSkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("grid gap-3", className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-24 w-full rounded-2xl" />
      ))}
    </div>
  );
}

/** A failed gate query: friendly message + Try again. */
export function GateQueryError({
  error,
  title,
  onRetry,
  isRetrying,
  className,
}: {
  error: unknown;
  title: string;
  onRetry: () => void;
  isRetrying?: boolean;
  /** Desktop cards drop the nested card chrome ("border-0 shadow-none"). */
  className?: string;
}) {
  return (
    <WardenErrorState
      className={className}
      title={title}
      description={getErrorMessage(error, "Something went wrong loading this data.")}
      onRetry={onRetry}
      isRetrying={isRetrying}
    />
  );
}

/** Empty list: icon tile + short line (+ optional hint). */
export function GateEmptyState({
  icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
}) {
  return (
    <div className={cn(softCardClasses, "flex flex-col items-center gap-3 px-6 py-10 text-center")}>
      <IconTile icon={icon} tone="muted" size="lg" shape="circle" />
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {description ? (
          <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
    </div>
  );
}

/** Search field with a leading icon and a 40px clear button. */
export function GateSearchInput({
  value,
  onChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  /** Accessible name (the placeholder is not a label). */
  label: string;
  className?: string;
}) {
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="search"
        placeholder={placeholder}
        aria-label={label}
        className="h-10 rounded-xl bg-card pl-9 pr-10 text-sm placeholder:text-sm [&::-webkit-search-cancel-button]:hidden"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          className="absolute right-0 top-0 grid h-10 w-10 place-items-center rounded-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Clear search"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * "Today only" notice shown when a KPI tile opened a list scoped to today, with a
 * button that drops the scope (the segmented filter itself never deselects).
 */
export function GateTodayOnlyNotice({ text, onClear }: { text: string; onClear: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-info/20 bg-info/5 py-1 pl-3 pr-1 text-sm text-info">
      <span className="flex min-w-0 items-center gap-2">
        <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{text}</span>
      </span>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-sm font-medium hover:bg-info/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" aria-hidden="true" />
        Show all
      </button>
    </div>
  );
}
