import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/**
 * The Hostel Admin's own support tickets (raised to the Hostylia support team). Plain RLS reads
 * (support_tickets_select_scoped), always filtered to the caller's tenant, paged and sorted in the
 * database. Writes go through src/lib/support-ticket.functions.ts.
 */

export const SUPPORT_PAGE = 10;

export type SupportSortKey = "created" | "updated" | "priority";
export interface SupportSort {
  key: SupportSortKey;
  dir: "asc" | "desc";
}
export const DEFAULT_SUPPORT_SORT: SupportSort = { key: "created", dir: "desc" };

export interface SupportTicketFilters {
  q: string;
  /** A stored status, or "ALL". */
  status: string;
  /** A stored priority, or "ALL". */
  priority: string;
}

export interface SupportTicketRow {
  id: string;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const COLUMNS = "id, subject, description, category, priority, status, created_at, updated_at";
// Priority is stored as text, so "urgent first" is read bucket by bucket (counted first),
// which keeps paging in the database.
const PRIORITY_ORDER = ["URGENT", "HIGH", "MEDIUM", "LOW"];

const loadError = () => new Error("We couldn't load your support tickets. Please try again.");

function baseQuery(tenantId: string, f: SupportTicketFilters, head = false) {
  let q = supabase
    .from("support_tickets")
    .select(COLUMNS, { count: "exact", head })
    .eq("tenant_id", tenantId);
  if (f.status !== "ALL") q = q.eq("status", f.status);
  if (f.priority !== "ALL") q = q.eq("priority", f.priority);
  // ilike wildcards and PostgREST separators are kept out of the term.
  const term = f.q.replace(/[,()*%\\]/g, " ").trim();
  if (term) q = q.ilike("subject", `%${term}%`);
  return q;
}

async function fetchTickets(
  tenantId: string,
  f: SupportTicketFilters,
  sort: SupportSort,
  page: number,
): Promise<{ rows: SupportTicketRow[]; total: number }> {
  const from = page * SUPPORT_PAGE;
  if (sort.key !== "priority") {
    const column = sort.key === "updated" ? "updated_at" : "created_at";
    const { data, error, count } = await baseQuery(tenantId, f)
      .order(column, { ascending: sort.dir === "asc" })
      .order("id")
      .range(from, from + SUPPORT_PAGE - 1);
    if (error) throw loadError();
    return { rows: data ?? [], total: count ?? 0 };
  }

  const order = sort.dir === "desc" ? PRIORITY_ORDER : [...PRIORITY_ORDER].reverse();
  const counts = await Promise.all(
    order.map((p) => baseQuery(tenantId, f, true).eq("priority", p)),
  );
  if (counts.some((c) => c.error)) throw loadError();
  const sizes = counts.map((c) => c.count ?? 0);
  const total = sizes.reduce((a, b) => a + b, 0);
  const rows: SupportTicketRow[] = [];
  let skip = from;
  let need = SUPPORT_PAGE;
  for (let i = 0; i < order.length && need > 0; i++) {
    const bucket = sizes[i] ?? 0;
    if (skip >= bucket) {
      skip -= bucket;
      continue;
    }
    const take = Math.min(need, bucket - skip);
    const { data, error } = await baseQuery(tenantId, f)
      .eq("priority", order[i] ?? "LOW")
      .order("created_at", { ascending: false })
      .order("id")
      .range(skip, skip + take - 1);
    if (error) throw loadError();
    rows.push(...(data ?? []));
    need -= take;
    skip = 0;
  }
  return { rows, total };
}

export function useSupportTickets(
  tenantId: string | null,
  f: SupportTicketFilters,
  sort: SupportSort,
  page: number,
) {
  return useQuery({
    queryKey: ["my-support-tickets", tenantId, "list", f, sort, page],
    enabled: !!tenantId,
    placeholderData: keepPreviousData,
    queryFn: () => fetchTickets(tenantId ?? "", f, sort, page),
  });
}

export interface SupportTicketCounts {
  open: number;
  inProgress: number;
  waitingForYou: number;
  resolved: number;
}

/** KPI counts: one head-count per status (never the rows themselves). */
export function useSupportTicketCounts(tenantId: string | null) {
  return useQuery({
    queryKey: ["my-support-tickets", tenantId, "counts"],
    enabled: !!tenantId,
    queryFn: async (): Promise<SupportTicketCounts> => {
      const count = (status: string) =>
        supabase
          .from("support_tickets")
          .select("id", { count: "exact", head: true })
          .eq("tenant_id", tenantId ?? "")
          .eq("status", status);
      const res = await Promise.all([
        count("OPEN"),
        count("IN_PROGRESS"),
        count("WAITING_FOR_ADMIN"),
        count("RESOLVED"),
      ]);
      if (res.some((r) => r.error)) {
        throw new Error("We couldn't load the ticket counts. Please try again.");
      }
      const [open, inProgress, waitingForYou, resolved] = res.map((r) => r.count ?? 0);
      return { open, inProgress, waitingForYou, resolved };
    },
  });
}
