import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

export interface ParentChild {
  guardian_id: string;
  student_id: string;
  student_name: string;
  tenant_id: string;
  property_id: string;
  property_name: string;
  status: string;
  can_view_attendance: boolean;
  can_view_complaints: boolean;
  can_view_gate_events: boolean;
  can_approve_gate_pass: boolean;
  can_pay_fees: boolean;
  can_view_child_profile: boolean;
  can_view_finance: boolean;
  can_view_notices: boolean;
  can_view_room_allocation: boolean;
  can_view_documents: boolean;
  can_create_complaints: boolean;
  can_edit_own_complaints: boolean;
  is_primary: boolean;
  bed_code: string | null;
  floor_name: string | null;
  block_name: string | null;
  allocation_status: string | null;
  /** students.admission_number (shown as "ID" on the child header). */
  admission_number: string;
  /**
   * students.photo_path in the private `avatars` bucket — sign it with
   * `useAvatarUrl` (storage RLS `can_read_profile_avatar` lets a linked
   * guardian read it). Null when no photo was uploaded.
   */
  photo_path: string | null;
  /**
   * rooms.room_number of the current allocation. Only ever non-null when
   * `can_view_room_allocation` is on: `rooms parent read` RLS gates the row
   * on the same flag, so the embed comes back null otherwise.
   */
  room_number: string | null;
}

const linkedChildRowSchema = z.object({
  link_id: z.string(),
  guardian_id: z.string(),
  student_id: z.string(),
  student_name: z.string(),
  tenant_id: z.string(),
  property_id: z.string(),
  property_name: z.string().nullable(),
});

const OPEN_ALLOCATION_STATUSES = ["ACTIVE", "PENDING_AGREEMENT", "PENDING_PAYMENT", "NOTICE_GIVEN"];

type AllocationEmbed = {
  status: string;
  deleted_at: string | null;
  beds?: {
    code: string;
    floors?: { name: string } | null;
    blocks?: { name: string } | null;
    rooms?: { room_number: string } | null;
  } | null;
};

/**
 * The caller's linked children, in three RLS-respecting steps:
 * 1. `fn_parent_linked_children()` (SECURITY DEFINER) lists the caller's own
 *    active links where both the link and the guardian account have portal
 *    access on — id, name, tenant and property only. It does not depend on
 *    "view child profile", so a child whose profile view is off still appears
 *    (its sections then show "not enabled" / its permitted sections still work).
 * 2. The link rows themselves (permission flags), read under
 *    `student_guardians_select_scoped`.
 * 3. Student details (status, admission no., photo, room) read under the
 *    `students parent read` policy — which still requires the profile flag, so
 *    for such a child these stay empty instead of being widened.
 * Any query error is thrown (not swallowed), so the frame shows "Couldn't
 * load" with Try again rather than a misleading "No linked children".
 */
async function fetchLinkedChildren(_userId: string): Promise<ParentChild[]> {
  // The function is not in the generated types yet; its result is validated below.
  const { data: rawRows, error: listError } = await supabase.rpc(
    "fn_parent_linked_children" as never,
  );
  if (listError) throw new Error(listError.message);
  const rows = z.array(linkedChildRowSchema).parse(rawRows ?? []);
  if (rows.length === 0) return [];

  const { data: links, error: linksError } = await supabase
    .from("student_guardians")
    .select(
      `id, is_primary,
       can_view_attendance, can_view_complaints, can_view_gate_events, can_approve_gate_pass, can_pay_fees,
       can_view_child_profile, can_view_finance, can_view_notices, can_view_room_allocation,
       can_view_documents, can_create_complaints, can_edit_own_complaints`,
    )
    .in(
      "id",
      rows.map((r) => r.link_id),
    );
  if (linksError) throw new Error(linksError.message);
  const linkById = new Map((links ?? []).map((l) => [l.id, l]));

  const { data: students, error: studentsError } = await supabase
    .from("students")
    .select(
      `id, status, admission_number, photo_path,
       allocations(status, deleted_at, beds(code, floors(name), blocks(name), rooms(room_number)))`,
    )
    .in("id", [...new Set(rows.map((r) => r.student_id))]);
  if (studentsError) throw new Error(studentsError.message);
  const studentById = new Map((students ?? []).map((st) => [st.id, st]));

  return rows.flatMap((row): ParentChild[] => {
    const link = linkById.get(row.link_id);
    if (!link) return [];
    const student = studentById.get(row.student_id);
    const alloc = ((student?.allocations ?? []) as AllocationEmbed[]).find(
      (a) => a.deleted_at === null && OPEN_ALLOCATION_STATUSES.includes(a.status),
    );
    return [
      {
        guardian_id: row.guardian_id,
        student_id: row.student_id,
        student_name: row.student_name,
        tenant_id: row.tenant_id,
        property_id: row.property_id,
        property_name: row.property_name ?? "",
        // Empty when the hostel turned "view child profile" off for this link.
        status: student?.status ?? "",
        can_view_attendance: link.can_view_attendance,
        can_view_complaints: link.can_view_complaints,
        can_view_gate_events: link.can_view_gate_events,
        can_approve_gate_pass: link.can_approve_gate_pass,
        can_pay_fees: link.can_pay_fees,
        can_view_child_profile: link.can_view_child_profile,
        can_view_finance: link.can_view_finance,
        can_view_notices: link.can_view_notices,
        can_view_room_allocation: link.can_view_room_allocation,
        can_view_documents: link.can_view_documents,
        can_create_complaints: link.can_create_complaints,
        can_edit_own_complaints: link.can_edit_own_complaints,
        is_primary: link.is_primary,
        bed_code: alloc?.beds?.code ?? null,
        floor_name: alloc?.beds?.floors?.name ?? null,
        block_name: alloc?.beds?.blocks?.name ?? null,
        allocation_status: alloc?.status ?? null,
        admission_number: student?.admission_number ?? "",
        photo_path: student?.photo_path ?? null,
        room_number: alloc?.beds?.rooms?.room_number ?? null,
      },
    ];
  });
}

export function useLinkedChildren(userId: string | null) {
  return useQuery({
    queryKey: ["parent-children", userId],
    enabled: !!userId,
    queryFn: () => fetchLinkedChildren(userId!),
    staleTime: 60_000,
  });
}
