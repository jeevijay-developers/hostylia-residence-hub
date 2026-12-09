import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { Database } from "@/integrations/supabase/types";

/**
 * The accountant-safe FINANCE IDENTITY of students (S3 / B25, migration
 * 20261208092200_accountant_student_finance_directory.sql).
 *
 * Since B25 a finance-only Accountant has no base-table read of `students`, `guardians` or
 * `student_guardians`: PostgREST embeds such as `invoices.select("..., students(full_name)")` come back
 * `null` for them. These SECURITY DEFINER RPCs return only what finance screens need, for properties the
 * caller is staff of (Hostel Admin, an assigned Accountant, a Warden who can see students or finance):
 * name, admission number, status, archived flag, portal-account flag and the current stay (room / bed
 * label, dates, fee plan, rent / deposit snapshots). Never phone, email, date of birth, photo, academic
 * data, guardians or KYC.
 *
 * - fn_student_finance_labels(ids[])   labels for rows already on screen (`fillStudentEmbeds`)
 * - fn_student_finance_directory(...)  the finance Students list (paged, searched, filtered)
 * - fn_student_finance_counts(...)     its filter-chip counts
 *
 * The mobile app calls the same RPCs (src/lib/db.pending.ts), so both apps show the same thing.
 *
 * Before B25 is deployed the RPCs are missing (PGRST202) and embeds still work, because the old policy
 * is still there: label look-ups then return an empty map and the list falls back to the direct read.
 */
export const studentFinanceLabelSchema = z.object({
  student_id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  property_id: z.string().uuid(),
  full_name: z.string(),
  admission_number: z.string(),
  status: z.string(),
  is_archived: z.boolean(),
  archived_at: z.string().nullable(),
  has_portal_account: z.boolean(),
  allocation_id: z.string().uuid().nullable(),
  allocation_status: z.string().nullable(),
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  room_number: z.string().nullable(),
  bed_code: z.string().nullable(),
  fee_plan_id: z.string().uuid().nullable(),
  rent_snapshot_paise: z.number().int().nullable(),
  deposit_snapshot_paise: z.number().int().nullable(),
  has_open_allocation: z.boolean(),
});
export type StudentFinanceLabel = z.infer<typeof studentFinanceLabelSchema>;

const directoryRowSchema = studentFinanceLabelSchema.extend({ total_count: z.number().int() });

export const STUDENT_FINANCE_FILTERS = [
  "ALL",
  "DUES",
  "APPLICANT",
  "VERIFIED",
  "ACTIVE",
  "NOTICE_GIVEN",
  "MOVED_OUT",
  "REJECTED",
  "ARCHIVED",
] as const;
export type StudentFinanceFilter = (typeof STUDENT_FINANCE_FILTERS)[number];

export const studentFinanceCountsSchema = z.object({
  total: z.number().int(),
  applicant: z.number().int(),
  verified: z.number().int(),
  active: z.number().int(),
  notice_given: z.number().int(),
  moved_out: z.number().int(),
  rejected: z.number().int(),
  archived: z.number().int(),
  /** Null when the caller cannot view invoices. */
  owes_dues: z.number().int().nullable(),
});
export type StudentFinanceCounts = z.infer<typeof studentFinanceCountsSchema>;

/** The B25 RPCs are not deployed yet (PostgREST: function not in the schema cache). */
export class StudentFinanceDirectoryUnavailableError extends Error {
  constructor() {
    super("Student finance directory is not available yet");
    this.name = "StudentFinanceDirectoryUnavailableError";
  }
}

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** Not in the generated DB types until they are regenerated after the migration is applied. */
function untyped(client: SupabaseClient): RpcClient {
  return client as unknown as RpcClient;
}

const LABEL_CHUNK = 500;

/**
 * Finance labels for the given student ids (duplicates / nulls ignored, chunked by 500). Ids the caller
 * may not see are simply missing from the map. Never throws for "not deployed": returns an empty map.
 */
export async function fetchStudentFinanceLabels(
  client: SupabaseClient,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, StudentFinanceLabel>> {
  const unique = Array.from(new Set(Array.from(ids).filter((v): v is string => !!v)));
  const out = new Map<string, StudentFinanceLabel>();
  for (let i = 0; i < unique.length; i += LABEL_CHUNK) {
    const { data, error } = await untyped(client).rpc("fn_student_finance_labels", {
      p_student_ids: unique.slice(i, i + LABEL_CHUNK),
    });
    if (error) {
      if (error.code === "PGRST202") return out;
      throw new Error("We couldn't load student names. Please try again.");
    }
    const parsed = z.array(studentFinanceLabelSchema).safeParse(data ?? []);
    if (!parsed.success) throw new Error("We couldn't read student names. Please try again.");
    for (const row of parsed.data) out.set(row.student_id, row);
  }
  return out;
}

/**
 * Fill `students` embeds that RLS returned as null (a finance-only Accountant since B25) from the
 * finance labels. Rows whose embed is present are untouched, so Hostel Admins and Wardens never
 * trigger a look-up. `toEmbed` maps a label onto the embed shape the screen already reads.
 */
export async function fillStudentEmbeds<R extends { student_id: string | null }, E>(
  client: SupabaseClient,
  rows: readonly R[],
  getEmbed: (row: R) => E | null | undefined,
  toEmbed: (label: StudentFinanceLabel) => E,
): Promise<Array<R & { students: E | null }>> {
  const missing = rows.filter((r) => !getEmbed(r) && r.student_id).map((r) => r.student_id);
  const labels = missing.length > 0 ? await fetchStudentFinanceLabels(client, missing) : null;
  return rows.map((r) => {
    const embed = getEmbed(r) ?? null;
    if (embed) return { ...r, students: embed };
    const label = r.student_id ? labels?.get(r.student_id) : undefined;
    return { ...r, students: label ? toEmbed(label) : null };
  });
}

/** `{ full_name }`: the most common embed shape. */
export const nameEmbed = (l: StudentFinanceLabel) => ({ full_name: l.full_name });
/** `{ full_name, admission_number }`. */
export const nameAndAdmissionEmbed = (l: StudentFinanceLabel) => ({
  full_name: l.full_name,
  admission_number: l.admission_number,
});

export interface StudentFinanceDirectoryPage {
  rows: StudentFinanceLabel[];
  total: number;
}

/** One page of a property's students for finance (search: name / admission number only). */
export async function fetchStudentFinanceDirectory(
  client: SupabaseClient,
  args: {
    propertyId: string;
    search?: string;
    filter: StudentFinanceFilter;
    sort: "NAME" | "RECENT";
    offset: number;
    limit: number;
  },
): Promise<StudentFinanceDirectoryPage> {
  const { data, error } = await untyped(client).rpc("fn_student_finance_directory", {
    p_property_id: args.propertyId,
    p_search: args.search?.trim() ? args.search.trim() : null,
    p_filter: args.filter,
    p_sort: args.sort,
    p_offset: args.offset,
    p_limit: args.limit,
  });
  if (error) {
    if (error.code === "PGRST202") throw new StudentFinanceDirectoryUnavailableError();
    throw new Error("We couldn't load students. Please try again.");
  }
  const parsed = z.array(directoryRowSchema).safeParse(data ?? []);
  if (!parsed.success) throw new Error("We couldn't read the student list. Please try again.");
  return {
    rows: parsed.data.map(({ total_count: _total, ...row }) => row),
    total: parsed.data[0]?.total_count ?? 0,
  };
}

export async function fetchStudentFinanceCounts(
  client: SupabaseClient,
  propertyId: string,
): Promise<StudentFinanceCounts> {
  const { data, error } = await untyped(client).rpc("fn_student_finance_counts", {
    p_property_id: propertyId,
  });
  if (error) {
    if (error.code === "PGRST202") throw new StudentFinanceDirectoryUnavailableError();
    throw new Error("We couldn't load the student counts. Please try again.");
  }
  const parsed = studentFinanceCountsSchema.safeParse(data);
  if (!parsed.success) throw new Error("We couldn't read the student counts. Please try again.");
  return parsed.data;
}

/**
 * Ids of a property's students whose name or admission number matches (live and archived), for
 * screens that filter finance rows by student name. Throws StudentFinanceDirectoryUnavailableError
 * before B25.
 */
export async function searchStudentFinanceIds(
  client: SupabaseClient,
  propertyId: string,
  search: string,
  limit = 100,
): Promise<string[]> {
  // Finance history includes archived students, so search both the live and the archived list.
  const pages = await Promise.all(
    (["ALL", "ARCHIVED"] as const).map((filter) =>
      fetchStudentFinanceDirectory(client, {
        propertyId,
        search,
        filter,
        sort: "NAME",
        offset: 0,
        limit,
      }),
    ),
  );
  return pages.flatMap((p) => p.rows.map((r) => r.student_id));
}

/**
 * Student ids at a property whose name matches `search`, for the "search by student name" boxes on
 * finance lists (payments, invoices). Admins, Wardens and granted Accountants still match through the
 * base table (unchanged). A finance-only Accountant reads no students rows since B25, so when the base
 * table finds nothing the finance directory is asked (name or admission number, live and archived).
 * Before B25 that call is skipped (not deployed), which is the old behaviour.
 */
export async function matchStudentIdsByName(
  client: SupabaseClient<Database>,
  propertyId: string,
  search: string,
  limit = 200,
): Promise<string[]> {
  const term = search.trim();
  if (!term) return [];
  const { data } = await client
    .from("students")
    .select("id")
    .eq("property_id", propertyId)
    .ilike("full_name", `%${term}%`)
    .limit(limit);
  const direct = (data ?? []).map((m) => m.id);
  if (direct.length > 0) return direct;
  try {
    return await searchStudentFinanceIds(client, propertyId, term, Math.min(limit, 100));
  } catch (e) {
    if (e instanceof StudentFinanceDirectoryUnavailableError) return [];
    throw e;
  }
}
