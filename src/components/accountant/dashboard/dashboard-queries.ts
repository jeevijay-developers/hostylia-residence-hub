import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import { fillStudentEmbeds, nameEmbed } from "@/lib/student-finance-directory";
import { last90DaysRange } from "@/lib/report-range";
import { getAgingBuckets, getCollectionReport } from "@/lib/reports.functions";

/**
 * Data for the Accountant Dashboard — the SAME queries (keys, filters, limits)
 * the dashboard has always run, moved out of the route file unchanged. Every
 * query runs with the accountant's own session (RLS-scoped); money stays in
 * integer paise until formatted for display.
 */

type CollectionCutoffs = { today: Date; week: Date; month: Date };
type CollectionTotals = { today: number; week: number; month: number };

type RpcError = { code?: string; message: string };
type UntypedRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: RpcError | null }>;
};

const collectionTotalsSchema = z.array(
  z.object({
    today_paise: z.coerce.number().int(),
    week_paise: z.coerce.number().int(),
    month_paise: z.coerce.number().int(),
  }),
);

const PAGE_SIZE = 1000;

/**
 * Captured, non-simulated payments of the property summed since each cut-off, in integer paise.
 * Summed in SQL by fn_collection_totals (migration 20261208093100, SECURITY INVOKER so payments RLS
 * applies exactly as for a table read). Until that is deployed (PGRST202 / 42883) the rows are read
 * page by page (the old single read was silently cut off at PostgREST's 1000-row limit) and summed here.
 */
async function readCollectionTotals(
  propertyId: string,
  cut: CollectionCutoffs,
): Promise<CollectionTotals> {
  const { data, error } = await (supabase as unknown as UntypedRpc).rpc("fn_collection_totals", {
    p_property_id: propertyId,
    p_today_start: cut.today.toISOString(),
    p_week_start: cut.week.toISOString(),
    p_month_start: cut.month.toISOString(),
  });
  if (!error) {
    const row = collectionTotalsSchema.parse(data)[0];
    return {
      today: row?.today_paise ?? 0,
      week: row?.week_paise ?? 0,
      month: row?.month_paise ?? 0,
    };
  }
  if (error.code !== "PGRST202" && error.code !== "42883") throw new Error(error.message);

  // Fetch from whichever cutoff is earlier — near a month boundary the
  // rolling calendar week can start before the 1st of this month.
  const queryFrom = cut.week < cut.month ? cut.week : cut.month;
  let today = 0;
  let week = 0;
  let month = 0;
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await supabase
      .from("payments")
      .select("id, amount_paise, paid_at")
      .eq("property_id", propertyId)
      .eq("status", "CAPTURED")
      .or("provider.is.null,provider.neq.simulated")
      .gte("paid_at", queryFrom.toISOString())
      .order("paid_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (page.error) throw new Error(page.error.message);
    const rows = page.data ?? [];
    for (const p of rows) {
      if (!p.paid_at) continue;
      const t = new Date(p.paid_at).getTime();
      if (t >= cut.month.getTime()) month += p.amount_paise;
      if (t >= cut.week.getTime()) week += p.amount_paise;
      if (t >= cut.today.getTime()) today += p.amount_paise;
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return { today, week, month };
}

/** Same "Today/This Week/This Month" captured-payments totals feed both the
 * "Today's Collection" KPI and the Collection Overview chart — one query. */
export function useAccountantCollectionsOverview(propertyId: string | null) {
  return useQuery({
    queryKey: ["accountant-collections-overview", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const dow = startOfToday.getDay();
      const mondayOffset = dow === 0 ? 6 : dow - 1;
      const startOfWeek = new Date(startOfToday);
      startOfWeek.setDate(startOfWeek.getDate() - mondayOffset);
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      return readCollectionTotals(propertyId ?? "", {
        today: startOfToday,
        week: startOfWeek,
        month: startOfMonth,
      });
    },
  });
}

export function useAccountantRecentPayments(propertyId: string | null) {
  return useQuery({
    queryKey: ["accountant-recent-payments", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, mode, amount_paise, status, provider, paid_at, created_at, student_id, students(full_name), invoices(invoice_number)",
        )
        .eq("property_id", propertyId ?? "")
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) throw new Error(error.message);
      // A finance-only Accountant reads no students rows (S3 / B25): names come from the labels RPC.
      return fillStudentEmbeds(supabase, data ?? [], (r) => r.students, nameEmbed);
    },
  });
}

export function useAccountantRecentInvoices(propertyId: string | null) {
  return useQuery({
    queryKey: ["accountant-recent-invoices", propertyId],
    enabled: !!propertyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("invoices")
        .select(
          "id, invoice_number, total_paise, due_date, status, student_id, students(full_name)",
        )
        .eq("property_id", propertyId ?? "")
        .is("deleted_at", null)
        .order("issue_date", { ascending: false })
        .limit(6);
      if (error) throw new Error(error.message);
      return fillStudentEmbeds(supabase, data ?? [], (r) => r.students, nameEmbed);
    },
  });
}

export type RecentPaymentRow = NonNullable<
  ReturnType<typeof useAccountantRecentPayments>["data"]
>[number];
export type RecentInvoiceRow = NonNullable<
  ReturnType<typeof useAccountantRecentInvoices>["data"]
>[number];

/**
 * Receivables figures from the database-aggregated collection report
 * (fn_collection_report / fn_aging_buckets — the same source as Reports and the
 * Admin Revenue page), so no invoice is dropped by a row limit and collections
 * are net of completed refunds. Query keys unchanged from the old dashboard
 * (the aging-buckets key is shared with Reports > Collections & aging).
 */
export function useAccountantReceivables(propertyId: string | null) {
  const collectionFn = useServerFn(getCollectionReport);
  const bucketsFn = useServerFn(getAgingBuckets);
  // All-time cohort: every live invoice of the property (no issue-date limit).
  const allTimeQ = useQuery({
    queryKey: ["accountant-collection-all-time", propertyId],
    enabled: !!propertyId,
    queryFn: () => collectionFn({ data: { property_id: propertyId ?? "" } }),
  });
  // Billed in the last 90 days — the denominator of Days Sales Outstanding.
  const dsoRange = last90DaysRange();
  const last90Q = useQuery({
    queryKey: ["accountant-collection-90d", propertyId, dsoRange.from, dsoRange.to],
    enabled: !!propertyId,
    queryFn: () =>
      collectionFn({
        data: { property_id: propertyId ?? "", from: dsoRange.from, to: dsoRange.to },
      }),
  });
  const bucketsQ = useQuery({
    queryKey: ["report-aging-buckets", propertyId],
    enabled: !!propertyId,
    queryFn: () => bucketsFn({ data: { property_id: propertyId ?? "" } }),
  });
  return { allTimeQ, last90Q, bucketsQ };
}
