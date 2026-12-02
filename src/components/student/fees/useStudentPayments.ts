import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/** Latest payments shown; a student has a handful a year, so this is a safety bound, not a page. */
export const PAYMENT_LIMIT = 50;

export interface StudentPaymentRow {
  id: string;
  payment_number: string;
  amount_paise: number;
  mode: string;
  status: string;
  paid_at: string | null;
  created_at: string;
  provider: string | null;
  invoice_id: string | null;
  invoices: { invoice_number: string } | null;
}

/**
 * The student's own payments, newest first (RLS: payments_student_read). Used by the
 * Payment History and Receipts sheets and the per-invoice Receipt action.
 */
export function useStudentPayments(studentId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["student-payments", studentId],
    enabled,
    queryFn: async (): Promise<StudentPaymentRow[]> => {
      const { data, error } = await supabase
        .from("payments")
        .select(
          "id, invoice_id, payment_number, amount_paise, mode, status, paid_at, created_at, provider, invoices(invoice_number)",
        )
        .eq("student_id", studentId)
        .order("created_at", { ascending: false })
        .limit(PAYMENT_LIMIT);
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
