import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { supabase } from "@/integrations/supabase/client";
import { last90DaysRange } from "@/lib/report-range";
import { getAgingBuckets, getCollectionReport } from "@/lib/reports.functions";

/**
 * Data for the Accountant Dashboard — the SAME queries (keys, filters, limits)
 * the dashboard has always run, moved out of the route file unchanged. Every
 * query runs with the accountant's own session (RLS-scoped); money stays in
 * integer paise until formatted for display.
 */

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
      // Fetch from whichever cutoff is earlier — near a month boundary the
      // rolling calendar week can start before the 1st of this month.
      const queryFrom = startOfWeek < startOfMonth ? startOfWeek : startOfMonth;

      const { data, error } = await supabase
        .from("payments")
        .select("amount_paise, paid_at")
        .eq("property_id", propertyId ?? "")
        .eq("status", "CAPTURED")
        .or("provider.is.null,provider.neq.simulated")
        .gte("paid_at", queryFrom.toISOString());
      if (error) throw new Error(error.message);

      let today = 0;
      let week = 0;
      let month = 0;
      for (const p of data ?? []) {
        if (!p.paid_at) continue;
        const t = new Date(p.paid_at).getTime();
        if (t >= startOfMonth.getTime()) month += p.amount_paise;
        if (t >= startOfWeek.getTime()) week += p.amount_paise;
        if (t >= startOfToday.getTime()) today += p.amount_paise;
      }
      return { today, week, month };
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
          "id, mode, amount_paise, status, provider, paid_at, created_at, students(full_name), invoices(invoice_number)",
        )
        .eq("property_id", propertyId ?? "")
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) throw new Error(error.message);
      return data ?? [];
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
        .select("id, invoice_number, total_paise, due_date, status, students(full_name)")
        .eq("property_id", propertyId ?? "")
        .is("deleted_at", null)
        .order("issue_date", { ascending: false })
        .limit(6);
      if (error) throw new Error(error.message);
      return data ?? [];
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
