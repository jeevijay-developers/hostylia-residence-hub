/** PostgREST returns at most this many rows per request (Supabase default max_rows). */
const PAGE_SIZE = 1000;
/** Safety stop for a runaway read; far above one property's open invoices or active stays. */
const MAX_ROWS = 20_000;

/**
 * Reads every page of a query that must not be silently cut off at PostgREST's 1000-row limit, one
 * request after another. `fetchPage(from, to)` must apply a stable, unique order (e.g. ...order("id"))
 * before `.range(from, to)`, or rows can repeat or go missing between pages. Returns what was read and
 * the first error, in the `{ data, error }` shape of a single Supabase read.
 */
export async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const data: T[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const page = await fetchPage(from, from + PAGE_SIZE - 1);
    if (page.error) return { data, error: page.error };
    const rows = page.data ?? [];
    data.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  return { data, error: null };
}
