import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import type { StudentInvoiceRow } from "./fee-status";

/**
 * The student's own invoices (RLS: invoices_student_read). Same query key and
 * select shape as the Home "Fees due" card so both screens share one cache entry
 * and always show the same numbers.
 */
export function useStudentInvoices(studentId: string) {
  return useQuery({
    queryKey: ["student-invoices", studentId],
    queryFn: async (): Promise<StudentInvoiceRow[]> => {
      const { data, error } = await supabase
        .from("invoices")
        .select("id, invoice_number, due_date, status, total_paise, balance_paise")
        .eq("student_id", studentId)
        .is("deleted_at", null)
        .order("issue_date", { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}
