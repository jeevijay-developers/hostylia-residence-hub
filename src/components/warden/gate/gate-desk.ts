import { useEffect, useMemo, useState } from "react";

import type { SortDir } from "@/components/dashboard/SortableHead";

/** Rows per desktop (lg+) table page (lists are capped at 50–100 rows server-side). */
export const GATE_DESK_PAGE = 10;

export interface ClientSort<K extends string> {
  key: K;
  dir: SortDir;
}

/**
 * Sorts a loaded list by an ISO timestamp / string accessor. Missing values
 * always sink to the bottom. `accessors` without the active key keep the
 * server's own order (the "default" sort).
 */
export function sortGateRows<T, K extends string>(
  list: T[],
  sort: ClientSort<K>,
  accessors: Partial<Record<K, (row: T) => string | null | undefined>>,
): T[] {
  const get = accessors[sort.key];
  if (!get) return list;
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    const av = get(a) ?? null;
    const bv = get(b) ?? null;
    if (av === bv) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    return av < bv ? -sign : sign;
  });
}

/**
 * Client-side paging over an already-loaded list. The page resets to the first
 * whenever `resetKey` changes (filter / search / sort) and is clamped if the
 * list shrinks under it (e.g. a decided pass leaves the Pending list).
 */
export function useGateDeskPage<T>(list: T[], resetKey: string, pageSize = GATE_DESK_PAGE) {
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
  }, [resetKey]);
  const lastPage = Math.max(0, Math.ceil(list.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const rows = useMemo(
    () => list.slice(current * pageSize, current * pageSize + pageSize),
    [list, current, pageSize],
  );
  return { page: current, setPage, rows, total: list.length, pageSize };
}
