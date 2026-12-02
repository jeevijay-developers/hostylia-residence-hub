import { useId, useState, type ReactNode } from "react";
import { ChevronRight, Pencil, type LucideIcon } from "lucide-react";

import { IconTile, softCardClasses, type StudentTone } from "@/components/student/ui";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

// ─── DataCell / DataStrip ────────────────────────────────────────────────────

export interface DataCellProps {
  icon: LucideIcon;
  label: string;
  /** null / undefined / "" render as "—" (announced as "Not provided"). */
  value: ReactNode;
  /** Span the whole strip (long values such as a full address). */
  isWide?: boolean;
  /** e.g. "break-all" for an email address. */
  valueClassName?: string;
  className?: string;
}

function isEmptyValue(value: ReactNode): boolean {
  return value === null || value === undefined || value === "" || value === false;
}

/**
 * One icon + label + value cell (a dt/dd pair) — render inside a DataStrip or
 * another <dl>.
 */
export function DataCell({ icon: Icon, label, value, valueClassName, className }: DataCellProps) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </dt>
      <dd
        className={cn(
          "mt-1 text-sm font-semibold text-foreground wrap-break-word sm:text-base",
          valueClassName,
        )}
      >
        {isEmptyValue(value) ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Not provided</span>
          </>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

/**
 * Columns on wide screens by cell count, with a vertical divider before every
 * cell that does not start a row. Static class strings so Tailwind sees them.
 */
const STRIP_COLUMNS: Record<1 | 2 | 3 | 4, { grid: string; cell: string }> = {
  1: { grid: "sm:grid-cols-1", cell: "" },
  2: {
    grid: "sm:grid-cols-2",
    cell: "sm:border-l sm:border-border/70 sm:pl-4 sm:nth-[2n+1]:border-l-0 sm:nth-[2n+1]:pl-0",
  },
  3: {
    grid: "sm:grid-cols-3",
    cell: "sm:border-l sm:border-border/70 sm:pl-4 sm:nth-[3n+1]:border-l-0 sm:nth-[3n+1]:pl-0",
  },
  4: {
    grid: "sm:grid-cols-4",
    cell: "sm:border-l sm:border-border/70 sm:pl-4 sm:nth-[4n+1]:border-l-0 sm:nth-[4n+1]:pl-0",
  },
};

export interface DataStripProps {
  cells: ReadonlyArray<DataCellProps>;
  /** Wide-screen columns (defaults to the number of non-wide cells, max 4). */
  columns?: 1 | 2 | 3 | 4;
  className?: string;
}

/**
 * Tinted strip of DataCells (mockup 32): two columns on phones, one row with
 * dividers on wider screens. Wide cells take a full row (put them last).
 */
export function DataStrip({ cells, columns, className }: DataStripProps) {
  const narrowCount = cells.filter((c) => !c.isWide).length;
  const cols = columns ?? (Math.min(4, Math.max(1, narrowCount)) as 1 | 2 | 3 | 4);
  const layout = STRIP_COLUMNS[cols];
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-x-4 gap-y-4 rounded-xl border border-border/60 bg-muted/50 p-3 sm:p-4",
        layout.grid,
        className,
      )}
    >
      {cells.map((cell) => (
        <DataCell
          key={cell.label}
          {...cell}
          className={cn(
            cell.isWide
              ? "col-span-2 sm:col-span-full sm:border-t sm:border-border/70 sm:pt-4"
              : layout.cell,
            cell.className,
          )}
        />
      ))}
    </dl>
  );
}

// ─── ProfileSectionCard ──────────────────────────────────────────────────────

export interface ProfileSectionEditAction {
  onClick: () => void;
  /** Visible text (default "Edit"). */
  label?: string;
  /** Accessible name, e.g. "Edit personal information". */
  ariaLabel: string;
  disabled?: boolean;
}

export interface ProfileSectionCardProps {
  icon: LucideIcon;
  tone?: StudentTone;
  title: string;
  /** One-line summary under the title ("Name, DOB, Gender, Mobile, Blood Group"). */
  summary: ReactNode;
  /** Tinted data strip shown when expanded. */
  cells?: ReadonlyArray<DataCellProps>;
  stripColumns?: 1 | 2 | 3 | 4;
  /** Extra body content (after the strip). */
  children?: ReactNode;
  /** Optional trailing element in the header row (e.g. a status TonePill). */
  badge?: ReactNode;
  editAction?: ProfileSectionEditAction;
  /** Uncontrolled initial state. */
  isDefaultOpen?: boolean;
  /** Controlled state (pass both). */
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/**
 * Section card from the profile mockups: icon tile + title + summary + chevron.
 * The header toggles an expandable body holding the tinted data strip (and any
 * children), with an optional Edit action at the bottom right.
 */
export function ProfileSectionCard({
  icon,
  tone = "primary",
  title,
  summary,
  cells,
  stripColumns,
  children,
  badge,
  editAction,
  isDefaultOpen = false,
  isOpen,
  onOpenChange,
  className,
}: ProfileSectionCardProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(isDefaultOpen);
  const open = isOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (isOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const titleId = useId();

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section aria-labelledby={titleId} className={cn(softCardClasses, "p-3 sm:p-4", className)}>
        <div className="flex items-center gap-2">
          {/* Heading wraps the trigger (WAI-ARIA accordion pattern) so every tab
              gets the same h1 -> h2 outline. */}
          <h2 className="flex min-w-0 flex-1 text-base font-normal">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="group flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <IconTile icon={icon} tone={tone} size="md" />
                <span className="min-w-0 flex-1">
                  <span
                    id={titleId}
                    className="block truncate text-base font-semibold text-foreground"
                  >
                    {title}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                    {summary}
                  </span>
                </span>
                <ChevronRight
                  className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
                  aria-hidden="true"
                />
              </button>
            </CollapsibleTrigger>
          </h2>
          {badge ? <span className="shrink-0">{badge}</span> : null}
        </div>

        <CollapsibleContent className="space-y-3 pt-3">
          {cells && cells.length > 0 ? <DataStrip cells={cells} columns={stripColumns} /> : null}
          {children}
          {editAction ? (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={editAction.onClick}
                disabled={editAction.disabled}
                aria-label={editAction.ariaLabel}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
                {editAction.label ?? "Edit"}
              </Button>
            </div>
          ) : null}
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
