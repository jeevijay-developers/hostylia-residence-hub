import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * Names of a property's staff for assignment lists and "assigned to" labels, from
 * `fn_property_staff_directory` (B24, migration 20261208092100_collab_backend_followups.sql).
 *
 * profiles is self-only under RLS, so a Warden's workspace could never show who a complaint is
 * assigned to, and the Admin list depended on the Admin-only `listStaff` server function. The RPC
 * returns only user id, display name, role, block scope, employee id and whether the person takes
 * complaints (no phone / email) to the property's Hostel Admins, wardens and accountants. The mobile
 * app reads the same RPC (src/features/staff/complaints/queries.ts), so both apps show the same names.
 *
 * `userIds`: people on screen (assignees) who may have left; they come back with `is_current = false`.
 */
export const staffDirectoryRowSchema = z.object({
  user_id: z.string().uuid(),
  full_name: z.string().nullable(),
  role: z.enum(["WARDEN", "HOSTEL_ADMIN", "ACCOUNTANT"]),
  block_id: z.string().uuid().nullable(),
  employee_id: z.string().nullable(),
  handles_complaints: z.boolean(),
  is_current: z.boolean(),
});
export type StaffDirectoryRow = z.infer<typeof staffDirectoryRowSchema>;

/** The RPC is not deployed yet (PostgREST: function not in the schema cache). */
export class StaffDirectoryUnavailableError extends Error {
  constructor() {
    super("Staff directory is not available yet");
    this.name = "StaffDirectoryUnavailableError";
  }
}

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

export async function fetchPropertyStaffDirectory(
  client: SupabaseClient,
  propertyId: string,
  userIds?: readonly string[],
): Promise<StaffDirectoryRow[]> {
  // Not in the generated DB types until they are regenerated after the migration is applied.
  const untyped = client as unknown as RpcClient;
  const { data, error } = await untyped.rpc("fn_property_staff_directory", {
    p_property_id: propertyId,
    p_user_ids: userIds && userIds.length > 0 ? [...userIds] : null,
  });
  if (error) {
    if (error.code === "PGRST202") throw new StaffDirectoryUnavailableError();
    throw new Error("We couldn't load the staff list. Please try again.");
  }
  const parsed = z.array(staffDirectoryRowSchema).safeParse(data ?? []);
  if (!parsed.success) throw new Error("We couldn't read the staff list. Please try again.");
  return parsed.data;
}

/** "Asha Rao", else "Warden W-12", else a role label: never an id. */
export function staffDisplayName(
  row: Pick<StaffDirectoryRow, "full_name" | "employee_id" | "role">,
) {
  const name = row.full_name?.trim();
  if (name) return name;
  const label =
    row.role === "HOSTEL_ADMIN"
      ? "Hostel Admin"
      : row.role === "ACCOUNTANT"
        ? "Accountant"
        : "Warden";
  return row.employee_id ? `${label} ${row.employee_id}` : label;
}
