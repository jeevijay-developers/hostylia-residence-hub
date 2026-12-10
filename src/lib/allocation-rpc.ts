import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";
import type { allocationCreateSchema } from "@/schemas/student";

type RpcError = { code?: string; message: string; hint?: string | null };

/** fn_allocate_student_bed (migration 20261209090200, BED1) is not in the generated DB types yet. */
type UntypedRpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: RpcError | null }>;
};

const resultSchema = z.object({
  allocation_id: z.string().uuid(),
  agreement_id: z.string().uuid().nullable(),
  student_status: z.string().nullable().optional(),
  reallocated: z.boolean().nullable().optional(),
  replayed: z.boolean().optional(),
});

export type AllocateStudentBedResult = z.infer<typeof resultSchema>;

/** Messages for the RPC's machine codes (HINT); anything else keeps the database's own message. */
const HINT_MESSAGES: Record<string, string> = {
  ALLOCATION_FORBIDDEN: "You don't have permission to allocate this bed to this student.",
  STUDENT_HAS_OPEN_ALLOCATION:
    "This student already has an active or pending allocation. Use Change bed instead.",
  BED_NOT_VACANT: "This bed is no longer vacant. Pick another bed.",
  BED_NOT_FOUND: "This bed no longer exists. Pick another bed.",
  BED_PROPERTY_MISMATCH: "This bed is in a different property from the student.",
  FEE_PLAN_INVALID: "Pick an active fee plan of this property.",
  IDEMPOTENCY_KEY_REUSED:
    "This request was already submitted with different details. Close the dialog, check the student's bed and try again.",
};

/**
 * Allocates a bed to an existing student in ONE transaction through fn_allocate_student_bed
 * (allocation PENDING_AGREEMENT + SENT agreement + audit; a MOVED_OUT student goes back to
 * VERIFIED). Runs as the caller (their JWT), so the RPC's own permission checks decide.
 * Returns null while the RPC is not deployed (PGRST202 / 42883): the caller then uses its legacy
 * two-request path, which the live database still accepts.
 */
export async function allocateStudentBedViaRpc(
  supabase: SupabaseClient<Database>,
  input: z.infer<typeof allocationCreateSchema>,
): Promise<AllocateStudentBedResult | null> {
  const { data, error } = await (supabase as unknown as UntypedRpcClient).rpc(
    "fn_allocate_student_bed",
    {
      p_student_id: input.student_id,
      p_bed_id: input.bed_id,
      p_fee_plan_id: input.fee_plan_id,
      p_start_date: input.start_date,
      p_rent_snapshot_paise: input.rent_snapshot_paise,
      p_deposit_snapshot_paise: input.deposit_snapshot_paise,
      p_billing_cycle_day: input.billing_cycle_day,
      p_notice_period_days: input.notice_period_days,
      p_expected_end_date: input.expected_end_date || null,
      p_lock_in_until: input.lock_in_until || null,
      p_request_id: input.client_request_id ?? null,
    },
  );
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return null;
    const friendly = error.hint ? HINT_MESSAGES[error.hint] : undefined;
    throw new Error(friendly ?? error.message);
  }
  const parsed = resultSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error("Couldn't read the allocation result. Refresh the page to check the bed.");
  }
  return parsed.data;
}
