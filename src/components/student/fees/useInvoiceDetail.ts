import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/**
 * One invoice's stored amounts (RLS: invoices_student_read / invoices_parent_read). Fee-plan components
 * are staff-only under RLS, so the breakdown is the invoice's own stored subtotal / discount / tax /
 * late fee — nothing is recalculated or itemised from the plan.
 */
export function useInvoiceDetail(invoiceId: string | null) {
  return useQuery({
    queryKey: ["student-invoice-detail", invoiceId],
    enabled: !!invoiceId,
    queryFn: async () => {
      if (!invoiceId) return null;
      const { data, error } = await supabase
        .from("invoices")
        .select(
          "id, invoice_number, issue_date, due_date, billing_period_start, billing_period_end, status, subtotal_paise, discount_paise, tax_paise, late_fee_paise, total_paise, paid_paise, refunded_paise, deposit_adjusted_paise, balance_paise, notes, allocations(rooms(room_number), beds(code))",
        )
        .eq("id", invoiceId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data;
    },
  });
}
