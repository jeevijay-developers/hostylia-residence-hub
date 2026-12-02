import { useMemo, useState, type ReactNode } from "react";
import { Info } from "lucide-react";

import { PaginationBar } from "@/components/dashboard/PaginationBar";
import { SortableHead, type SortDir } from "@/components/dashboard/SortableHead";
import { TableSkeleton } from "@/components/dashboard/TableSkeleton";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface Column<Row> {
  key: keyof Row & string;
  header: string;
  render?: (row: Row) => ReactNode;
  sortable?: boolean;
  align?: "left" | "right";
}

interface Props<Row extends Record<string, unknown>> {
  rows: Row[];
  columns: Column<Row>[];
  pageSize?: number;
  empty?: ReactNode;
  /** While true, shows column-shaped skeleton rows instead of treating an
   * empty `rows` (the default before a query resolves) as a real empty result. */
  isLoading?: boolean;
  /** The query behind `rows` failed: shows an error with Try again, never "no data". */
  isError?: boolean;
  onRetry?: () => void;
  /** Optional summary row pinned under the table on every page (e.g. a total). Not sorted or paged. */
  footer?: Row;
  /** A stable key per row (defaults to the row's position). */
  rowKey?: (row: Row, index: number) => string;
  /** `rows` is already one server page: no client sorting or paging (the caller pages). */
  isServerPaged?: boolean;
  /** No outer border (the table sits inside a Card that already has one). */
  bare?: boolean;
}

/**
 * Reusable read-only table for report surfaces. Sorting and paging are client-side over the
 * already-fetched, RLS-scoped rows (or none at all for a server-paged list). Every query feeding
 * it runs with the user's session — never the service role.
 */
export function ReportTable<Row extends Record<string, unknown>>({
  rows,
  columns,
  pageSize = 25,
  empty,
  isLoading = false,
  isError = false,
  onRetry,
  footer,
  rowKey,
  isServerPaged = false,
  bare = false,
}: Props<Row>) {
  const [sortKey, setSortKey] = useState<string>("");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sortKey || isServerPaged) return rows;
    const arr = [...rows];
    arr.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === bv) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), "en-IN", { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
    return arr;
  }, [rows, sortKey, sortDir, isServerPaged]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  // A shorter result (new filter, refetch) never leaves the page past the end.
  const shownPage = Math.min(page, totalPages - 1);
  const paged = isServerPaged
    ? sorted
    : sorted.slice(shownPage * pageSize, (shownPage + 1) * pageSize);

  const frame = bare ? "overflow-x-auto" : "overflow-x-auto rounded-2xl border border-border/80";

  if (isError) {
    return (
      <div
        className={cn("py-10 text-center", !bare && "rounded-2xl border border-border/80")}
        role="alert"
      >
        <p className="text-sm text-muted-foreground">
          Couldn’t load this report. Please try again.
        </p>
        {onRetry ? (
          <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  }

  if (!isLoading && rows.length === 0) {
    return (
      <div
        className={cn(
          "flex items-center justify-center gap-3 p-6 text-center",
          !bare && "rounded-2xl border border-border/80",
        )}
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
          <Info className="h-4 w-4" aria-hidden="true" />
        </span>
        <p className="text-sm text-muted-foreground">
          {empty ?? "No data for the selected filters."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className={frame}>
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) =>
                c.sortable && !isServerPaged ? (
                  <SortableHead
                    key={c.key}
                    label={c.header}
                    sortKey={c.key}
                    activeKey={sortKey}
                    dir={sortDir}
                    align={c.align}
                    onSort={(key, dir) => {
                      setSortKey(key);
                      setSortDir(dir);
                      setPage(0);
                    }}
                  />
                ) : (
                  <TableHead key={c.key} className={cn(c.align === "right" && "text-right")}>
                    {c.header}
                  </TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          {isLoading ? (
            <TableSkeleton columns={columns.length} />
          ) : (
            <TableBody>
              {paged.map((row, i) => (
                <TableRow key={rowKey ? rowKey(row, i) : `${shownPage}-${i}`}>
                  {columns.map((c) => (
                    <TableCell
                      key={c.key}
                      className={cn(c.align === "right" && "text-right tabular-nums")}
                    >
                      {c.render ? c.render(row) : String(row[c.key] ?? "")}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          )}
          {footer && !isLoading ? (
            <TableFooter>
              <TableRow>
                {columns.map((c) => (
                  <TableCell
                    key={c.key}
                    className={cn(
                      "font-semibold",
                      c.align === "right" && "text-right tabular-nums",
                    )}
                  >
                    {c.render ? c.render(footer) : String(footer[c.key] ?? "")}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>
      {!isServerPaged && totalPages > 1 ? (
        <div className={cn(bare && "border-t border-border/60 pt-2")}>
          <PaginationBar
            page={shownPage}
            pageSize={pageSize}
            total={sorted.length}
            onPageChange={setPage}
          />
        </div>
      ) : null}
    </div>
  );
}
