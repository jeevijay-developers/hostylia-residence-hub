import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

export interface HostelContact {
  name: string;
  phone: string | null;
  email: string | null;
}

function clean(value: string | null | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/**
 * The hostel office's own phone / email, from the student's property row
 * (RLS properties_select_student: only the property the student lives in).
 * Staff contact details are not readable by students (profiles RLS is self-only),
 * so this is the only direct contact channel available to them.
 */
export function useHostelContact(propertyId: string | null | undefined) {
  return useQuery({
    queryKey: ["student-hostel-contact", propertyId],
    enabled: !!propertyId,
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<HostelContact | null> => {
      if (!propertyId) return null;
      const { data, error } = await supabase
        .from("properties")
        .select("name, phone, email")
        .eq("id", propertyId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      return { name: data.name, phone: clean(data.phone), email: clean(data.email) };
    },
  });
}

/** `tel:` href for a stored phone number (keeps digits and a leading +). */
export function telHref(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}
