import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import { TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export type SortDir = "asc" | "desc";

/**
 * A table column header that sorts the (server-paged) list. Clicking the
 * active column flips the direction; clicking another column sorts by it,
 * newest / largest first. aria-sort tells screen readers the current order.
 */
export function SortableHead<K extends string>({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: K;
  activeKey: K;
  dir: SortDir;
  onSort: (key: K, dir: SortDir) => void;
  align?: "left" | "right";
}) {
  const isActive = activeKey === sortKey;
  const Icon = !isActive ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead
      className={cn(align === "right" && "text-right")}
      aria-sort={isActive ? (dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey, isActive ? (dir === "asc" ? "desc" : "asc") : "desc")}
        className={cn(
          "-mx-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-medium transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          align === "right" && "flex-row-reverse",
          isActive && "text-foreground",
        )}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <Icon
          className={cn("h-3.5 w-3.5", isActive ? "text-primary" : "text-muted-foreground/60")}
          aria-hidden="true"
        />
      </button>
    </TableHead>
  );
}
