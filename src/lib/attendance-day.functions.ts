import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import {
  BED_HOLDING,
  addDays,
  attendancePoints,
  dayPoints,
  isRpcMissing,
  loadError,
  loadPropertyDay,
  onePerStudentDay,
  readAll,
  readDailyTallies,
  readMarks,
  studentsOnLeave,
  studentsOnOutPass,
  untypedRpc,
  type AttendanceDayPoint,
  type MarkRow,
  type TodayStatus,
} from "@/lib/property-attendance.functions";

/**
 * Data for the Attendance workspace (/admin/attendance and /warden/attendance):
 * one property, one property-local day at a time. Read with the caller's own RLS-scoped client and
 * aggregated here, so the page receives one table page and a few numbers.
 *
 * Status of a student on a day — the same precedence the admin marking roster
 * has always used (see `effective` in the previous admin.attendance.tsx and
 * summarizeAttendance in src/lib/attendance-status.ts):
 *   1. APPROVED leave covering the day            -> ON_LEAVE (locked)
 *   2. Out on a gate pass (fn_students_on_out_pass) -> OUT_PASS (locked)
 *   3. the day's saved mark (DAILY row preferred)  -> its status
 *   4. otherwise                                   -> NOT_MARKED
 * Students = ACTIVE, non-deleted students of the property (the population the
 * marking roster and bulkMarkAttendance have always used), narrowed to the
 * blocks the caller may view attendance for (see loadAttendanceScope).
 * Attendance % = (Present + Late) / (Present + Late + Absent); leave, Out-pass
 * and Not marked are in neither side (v_attendance_monthly_summary rule).
 */

type Db = SupabaseClient<Database>;

const DAY_STATUSES = [
  "PRESENT",
  "LATE",
  "ABSENT",
  "ON_LEAVE",
  "OUT_PASS",
  "NOT_MARKED",
] as const satisfies readonly TodayStatus[];

const propertyIdField = z
  .string()
  .uuid("This property could not be identified. Please refresh and try again.");

const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.")
  .refine((d) => {
    const parsed = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d;
  }, "Pick a valid date.");

interface ResidentRecord {
  id: string;
  full_name: string;
  admission_number: string;
  photo_path: string | null;
  allocations: {
    status: string;
    deleted_at: string | null;
    room_id: string;
    block_id: string | null;
    floor_id: string;
    rooms: { room_number: string } | null;
    beds: { code: string } | null;
    blocks: { name: string } | null;
    floors: { name: string } | null;
  }[];
}

function readResidents(supabase: Db, propertyId: string) {
  return readAll<ResidentRecord>((from, to, withCount) =>
    supabase
      .from("students")
      .select(
        "id, full_name, admission_number, photo_path, allocations(status, deleted_at, room_id, block_id, floor_id, rooms(room_number), beds(code), blocks(name), floors(name))",
        withCount ? { count: "exact" } : undefined,
      )
      .eq("property_id", propertyId)
      .eq("status", "ACTIVE")
      .is("deleted_at", null)
      .in("allocations.status", BED_HOLDING)
      .is("allocations.deleted_at", null)
      .order("full_name")
      .order("id")
      .range(from, to),
  );
}

/** The student's current stay: the ACTIVE allocation, else any other bed-holding one. */
function stayOf(r: ResidentRecord) {
  const live = r.allocations.filter((a) => !a.deleted_at && BED_HOLDING.includes(a.status));
  return live.find((a) => a.status === "ACTIVE") ?? live[0] ?? null;
}

/* ------------------------------------------------------------------ scope */

export interface BlockRights {
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
}
const ALL_RIGHTS: BlockRights = { view: true, create: true, edit: true, delete: true };
const NO_RIGHTS: BlockRights = { view: false, create: false, edit: false, delete: false };

/**
 * What the caller may do with attendance, per block of the property. Students,
 * allocations and blocks are readable property-wide for a Warden, but the
 * attendance policies are block-scoped (can_{view,create,edit,delete}_attendance
 * (uid, tenant, property, block), which read role_assignments.block_id), so the
 * workspace asks those same SQL checkers for every block instead of guessing.
 */
export interface AttendanceScope {
  /** Hostel Admin of the property (att_admin_all): every block, every verb. */
  isAdmin: boolean;
  /** Rights for a row / student without a block — for a property-wide grant, the same as every block. */
  unassigned: BlockRights;
  /** Rights per block of the property that the caller can read. */
  blocks: { id: string; rights: BlockRights }[];
}

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

const VERBS = ["view", "create", "edit", "delete"] as const;

const rightsSchema = z.object({
  view: z.boolean(),
  create: z.boolean(),
  edit: z.boolean(),
  delete: z.boolean(),
});
const scopeSchema = z.object({
  is_admin: z.boolean(),
  unassigned: rightsSchema,
  blocks: z.array(rightsSchema.extend({ id: z.string().uuid() })),
});

/**
 * One call: fn_my_attendance_scope (migration 20261208093100) runs the same can_*_attendance checks for
 * "no block" and every block in SQL and lists the blocks with at least one right (a block it leaves out
 * resolves to the no-block rights in rightsResolver, the same answer). Until it is deployed the old
 * per-block fan-out (1 + 4 x (blocks + 1) round trips) runs instead.
 */
async function loadAttendanceScope(
  supabase: Db,
  userId: string,
  propertyId: string,
): Promise<AttendanceScope> {
  const { data, error } = await untypedRpc(supabase).rpc("fn_my_attendance_scope", {
    p_property_id: propertyId,
  });
  if (!error) {
    const parsed = scopeSchema.safeParse(data);
    if (!parsed.success) throw loadError();
    const scope = parsed.data;
    if (scope.is_admin) return { isAdmin: true, unassigned: ALL_RIGHTS, blocks: [] };
    return {
      isAdmin: false,
      unassigned: scope.unassigned,
      blocks: scope.blocks.map(({ id, ...rights }) => ({ id, rights })),
    };
  }
  if (!isRpcMissing(error)) throw loadError();
  return loadAttendanceScopeLegacy(supabase, userId, propertyId);
}

async function loadAttendanceScopeLegacy(
  supabase: Db,
  userId: string,
  propertyId: string,
): Promise<AttendanceScope> {
  const client = supabase as unknown as RpcClient;
  const { data: prop, error } = await supabase
    .from("properties")
    .select("tenant_id")
    .eq("id", propertyId)
    .maybeSingle();
  if (error || !prop) throw loadError();
  const base = { _user_id: userId, _tenant_id: prop.tenant_id, _property_id: propertyId };
  const admin = await client.rpc("is_hostel_admin", base);
  if (admin.data === true) return { isAdmin: true, unassigned: ALL_RIGHTS, blocks: [] };

  const { data: blockRows } = await supabase
    .from("blocks")
    .select("id")
    .eq("property_id", propertyId)
    .is("deleted_at", null);
  const check = async (block: string | null): Promise<BlockRights> => {
    const res = await Promise.all(
      VERBS.map((v) => client.rpc(`can_${v}_attendance`, { ...base, _block_id: block })),
    );
    // Fail closed: an error reads as "not allowed".
    return {
      view: res[0]?.data === true,
      create: res[1]?.data === true,
      edit: res[2]?.data === true,
      delete: res[3]?.data === true,
    };
  };
  const ids = (blockRows ?? []).map((b) => b.id);
  const [unassigned, ...perBlock] = await Promise.all([check(null), ...ids.map((id) => check(id))]);
  return {
    isAdmin: false,
    unassigned: unassigned ?? NO_RIGHTS,
    blocks: ids.map((id, i) => ({ id, rights: perBlock[i] ?? NO_RIGHTS })),
  };
}

function rightsResolver(scope: AttendanceScope) {
  const byBlock = new Map(scope.blocks.map((b) => [b.id, b.rights]));
  // A property-wide grant answers the same for every block, so a block missing
  // from the list falls back to the no-block answer (false for a block-scoped Warden).
  return (block: string | null): BlockRights =>
    scope.isAdmin
      ? ALL_RIGHTS
      : block
        ? (byBlock.get(block) ?? scope.unassigned)
        : scope.unassigned;
}

async function dayStatuses(supabase: Db, userId: string, propertyId: string, date: string) {
  const [scope, residents, marks, onLeave, outPass] = await Promise.all([
    loadAttendanceScope(supabase, userId, propertyId),
    readResidents(supabase, propertyId),
    readMarks(supabase, propertyId, date, date),
    studentsOnLeave(supabase, propertyId, date),
    studentsOnOutPass(supabase, propertyId, date),
  ]);
  const dayMarks = new Map<string, MarkRow>();
  for (const m of onePerStudentDay(marks).values()) dayMarks.set(m.student_id, m);

  const statusOf = (id: string): TodayStatus => {
    if (onLeave.has(id)) return "ON_LEAVE";
    if (outPass.has(id)) return "OUT_PASS";
    const saved = dayMarks.get(id)?.status;
    return DAY_STATUSES.find((s) => s === saved) ?? "NOT_MARKED";
  };
  const rightsOf = rightsResolver(scope);
  // A property-wide grant keeps writing block_id = null (the marking screens'
  // existing behaviour); a block-scoped one must write the student's block, or
  // the block-scoped insert policy rejects the row.
  const writesWithBlock = !(scope.unassigned.create && scope.unassigned.edit);
  return residents.flatMap((r) => {
    const stay = stayOf(r);
    const blockId = stay?.block_id ?? null;
    if (!rightsOf(blockId).view) return [];
    const mark = dayMarks.get(r.id) ?? null;
    const writeBlockId = writesWithBlock ? blockId : null;
    const target = rightsOf(writeBlockId);
    // bulkMarkAttendance upserts: the INSERT check always applies to the new row,
    // and an existing row also needs UPDATE rights on its old and new block.
    const canMark = target.create && (!mark || (target.edit && rightsOf(mark.block_id).edit));
    return [
      {
        ...r,
        stay,
        blockId,
        status: statusOf(r.id),
        onApprovedLeave: onLeave.has(r.id),
        mark,
        writeBlockId,
        canMark,
        canClear: !!mark && rightsOf(mark.block_id).delete,
      },
    ];
  });
}

/** The caller's attendance rights per block (for the block filter and action gating). */
export const getAttendanceScope = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => z.object({ property_id: propertyIdField }).parse(d))
  .handler(async ({ data, context }): Promise<AttendanceScope> =>
    loadAttendanceScope(context.supabase, context.userId, data.property_id),
  );

/* ------------------------------------------------------------ SQL roster */

const sqlRosterSchema = z.object({
  total: z.coerce.number().int(),
  counts: z.object({
    PRESENT: z.coerce.number().int(),
    LATE: z.coerce.number().int(),
    ABSENT: z.coerce.number().int(),
    ON_LEAVE: z.coerce.number().int(),
    OUT_PASS: z.coerce.number().int(),
    NOT_MARKED: z.coerce.number().int(),
  }),
  rows: z.array(
    z.object({
      student_id: z.string(),
      full_name: z.string(),
      admission_number: z.string(),
      photo_path: z.string().nullable(),
      block_name: z.string().nullable(),
      floor_name: z.string().nullable(),
      room_number: z.string().nullable(),
      bed_code: z.string().nullable(),
      status: z.enum(DAY_STATUSES),
      on_leave: z.boolean(),
      mark: z
        .object({
          id: z.string(),
          status: z.string(),
          notes: z.string().nullable(),
          marked_at: z.string(),
        })
        .nullable(),
      write_block_id: z.string().nullable(),
      can_mark: z.boolean(),
      can_clear: z.boolean(),
    }),
  ),
});
type SqlRoster = z.infer<typeof sqlRosterSchema>;

interface SqlRosterArgs {
  propertyId: string;
  date: string;
  blockId: string | null;
  floorId: string | null;
  roomId: string | null;
  status: TodayStatus | null;
  q: string;
  limit: number;
  offset: number;
}

const EMPTY_COUNTS = (): Record<TodayStatus, number> =>
  Object.fromEntries(DAY_STATUSES.map((s) => [s, 0])) as Record<TodayStatus, number>;

/**
 * The day roster paged, filtered and counted in SQL by fn_attendance_day_roster (9-argument version,
 * migration 20261208093100): same population, precedence, block visibility and per-row write rights as
 * dayStatuses below, without reading the whole property on every page, filter or search change.
 * null = that version is not deployed yet (callers fall back to dayStatuses). A caller who may not view
 * attendance anywhere in the property gets an empty roster, as dayStatuses gives them.
 */
async function readSqlRoster(supabase: Db, a: SqlRosterArgs): Promise<SqlRoster | null> {
  const { data, error } = await untypedRpc(supabase).rpc("fn_attendance_day_roster", {
    p_property_id: a.propertyId,
    p_date: a.date,
    p_block_id: a.blockId,
    p_search: a.q.trim() || null,
    p_status: a.status,
    p_limit: a.limit,
    p_offset: a.offset,
    p_floor_id: a.floorId,
    p_room_id: a.roomId,
  });
  if (error) {
    if (isRpcMissing(error)) return null;
    if (error.hint === "ATTENDANCE_FORBIDDEN")
      return { total: 0, counts: EMPTY_COUNTS(), rows: [] };
    throw loadError();
  }
  const parsed = sqlRosterSchema.safeParse(data);
  if (!parsed.success) throw loadError();
  return parsed.data;
}

/* ---------------------------------------------------------------- summary */

export interface AttendanceDaySummary {
  date: string;
  /** Property-local today. */
  today: string;
  timeZone: string;
  /** Active students counted for attendance. */
  students: number;
  counts: Record<TodayStatus, number>;
}

export const getAttendanceDaySummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => z.object({ property_id: propertyIdField, date: dateField }).parse(d))
  .handler(async ({ data, context }): Promise<AttendanceDaySummary> => {
    const { supabase, userId } = context;
    const { tz, today } = await loadPropertyDay(supabase, data.property_id);
    const sql = await readSqlRoster(supabase, {
      propertyId: data.property_id,
      date: data.date,
      blockId: null,
      floorId: null,
      roomId: null,
      status: null,
      q: "",
      limit: 1,
      offset: 0,
    });
    // Unfiltered: total = every visible student, counts = their day statuses.
    if (sql) {
      return { date: data.date, today, timeZone: tz, students: sql.total, counts: sql.counts };
    }
    const rows = await dayStatuses(supabase, userId, data.property_id, data.date);
    const counts = EMPTY_COUNTS();
    for (const r of rows) counts[r.status] += 1;
    return { date: data.date, today, timeZone: tz, students: rows.length, counts };
  });

/* ----------------------------------------------------------------- roster */

export interface AttendanceDayRow {
  id: string;
  full_name: string;
  admission_number: string;
  photo_path: string | null;
  room: string | null;
  bed: string | null;
  block: string | null;
  floor: string | null;
  status: TodayStatus;
  /** Approved leave covers the day: attendance is derived, never marked by hand. */
  onApprovedLeave: boolean;
  /** The day's saved attendance row (kept even when leave / Out-pass overrides it). */
  mark: { id: string; status: string; notes: string | null; marked_at: string } | null;
  /** block_id a mark for this student must be written with (null = the existing behaviour). */
  writeBlockId: string | null;
  /** The caller's attendance policies allow saving a mark for this student's block. */
  canMark: boolean;
  /** The caller may delete this day's saved row (block-scoped DELETE policy). */
  canClear: boolean;
}

export interface AttendanceDayRoster {
  date: string;
  today: string;
  timeZone: string;
  total: number;
  rows: AttendanceDayRow[];
}

const rosterInput = z.object({
  property_id: propertyIdField,
  date: dateField,
  block_id: z.string().uuid().nullable(),
  floor_id: z.string().uuid().nullable(),
  room_id: z.string().uuid().nullable(),
  status: z.enum(DAY_STATUSES).nullable(),
  q: z.string().max(80),
  page: z.number().int().min(0).max(100_000),
  page_size: z.number().int().min(1).max(1000),
});
export type AttendanceDayRosterInput = z.infer<typeof rosterInput>;

export const getAttendanceDayRoster = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => rosterInput.parse(d))
  .handler(async ({ data, context }): Promise<AttendanceDayRoster> => {
    const { supabase, userId } = context;
    const { tz, today } = await loadPropertyDay(supabase, data.property_id);
    const sql = await readSqlRoster(supabase, {
      propertyId: data.property_id,
      date: data.date,
      blockId: data.block_id,
      floorId: data.floor_id,
      roomId: data.room_id,
      status: data.status,
      q: data.q,
      limit: data.page_size,
      offset: data.page * data.page_size,
    });
    if (sql) {
      return {
        date: data.date,
        today,
        timeZone: tz,
        total: sql.total,
        rows: sql.rows.map((r) => ({
          id: r.student_id,
          full_name: r.full_name,
          admission_number: r.admission_number,
          photo_path: r.photo_path,
          room: r.room_number,
          bed: r.bed_code,
          block: r.block_name,
          floor: r.floor_name,
          status: r.status,
          onApprovedLeave: r.on_leave,
          mark: r.mark
            ? {
                id: r.mark.id,
                status: r.mark.status,
                notes: r.mark.notes,
                marked_at: r.mark.marked_at,
              }
            : null,
          writeBlockId: r.write_block_id,
          canMark: r.can_mark,
          canClear: r.can_clear,
        })),
      };
    }

    const rows = await dayStatuses(supabase, userId, data.property_id, data.date);
    const q = data.q.trim().toLowerCase();

    const matching = rows.filter(
      (r) =>
        (!data.block_id || r.blockId === data.block_id) &&
        (!data.floor_id || r.stay?.floor_id === data.floor_id) &&
        (!data.room_id || r.stay?.room_id === data.room_id) &&
        (!data.status || r.status === data.status) &&
        (!q ||
          r.full_name.toLowerCase().includes(q) ||
          r.admission_number.toLowerCase().includes(q) ||
          (r.stay?.rooms?.room_number ?? "").toLowerCase().includes(q)),
    );
    const start = data.page * data.page_size;
    return {
      date: data.date,
      today,
      timeZone: tz,
      total: matching.length,
      rows: matching.slice(start, start + data.page_size).map((r) => ({
        id: r.id,
        full_name: r.full_name,
        admission_number: r.admission_number,
        photo_path: r.photo_path,
        room: r.stay?.rooms?.room_number ?? null,
        bed: r.stay?.beds?.code ?? null,
        block: r.stay?.blocks?.name ?? null,
        floor: r.stay?.floors?.name ?? null,
        status: r.status,
        onApprovedLeave: r.onApprovedLeave,
        mark: r.mark
          ? {
              id: r.mark.id,
              status: r.mark.status,
              notes: r.mark.notes,
              marked_at: r.mark.marked_at,
            }
          : null,
        writeBlockId: r.writeBlockId,
        canMark: r.canMark,
        canClear: r.canClear,
      })),
    };
  });

/* ------------------------------------------------------------------ trend */

export interface AttendanceWindow {
  from: string;
  to: string;
  points: AttendanceDayPoint[];
}

/** Attendance % per property-local day in [from, to] (at most 62 days, never past today). */
export const getAttendanceWindow = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z
      .object({ property_id: propertyIdField, from: dateField, to: dateField })
      .refine((v) => v.from <= v.to, "The start date must be before the end date.")
      .refine(
        (v) =>
          (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / 86_400_000 < 62,
        "Pick a shorter period.",
      )
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<AttendanceWindow> => {
    const { supabase } = context;
    const { today } = await loadPropertyDay(supabase, data.property_id);
    const to = data.to < today ? data.to : today;
    if (data.from > to) return { from: data.from, to, points: [] };
    const dates: string[] = [];
    for (let d = data.from; d <= to; d = addDays(d, 1)) dates.push(d);
    return {
      from: data.from,
      to,
      points: await attendancePoints(supabase, data.property_id, dates),
    };
  });

/* ---------------------------------------------------------------- average */

export interface AttendanceAverage {
  /** Window ends today (property-local), 30 days. */
  from: string;
  to: string;
  /** Pooled (Present + Late) / (Present + Late + Absent) over the window, rounded; null if nothing marked. */
  pct: number | null;
  /** Same for the 30 days before the window. */
  previousPct: number | null;
  /** pct − previousPct in percentage points; null when either is null. */
  deltaPp: number | null;
}

const AVERAGE_DAYS = 30;

function pooledPct(marks: MarkRow[]) {
  let attended = 0;
  let absent = 0;
  for (const m of onePerStudentDay(marks).values()) {
    if (m.status === "PRESENT" || m.status === "LATE") attended += 1;
    else if (m.status === "ABSENT") absent += 1;
  }
  const base = attended + absent;
  return base > 0 ? Math.round((attended / base) * 100) : null;
}

/** pooledPct over SQL per-day tallies for the days in [fromDate, toDate]. */
function pooledTallyPct(
  tallies: Map<string, { attended: number; absent: number }>,
  fromDate: string,
  toDate: string,
) {
  let attended = 0;
  let absent = 0;
  for (const [date, t] of tallies) {
    if (date < fromDate || date > toDate) continue;
    attended += t.attended;
    absent += t.absent;
  }
  const base = attended + absent;
  return base > 0 ? Math.round((attended / base) * 100) : null;
}

export const getAttendanceAverage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => z.object({ property_id: propertyIdField }).parse(d))
  .handler(async ({ data, context }): Promise<AttendanceAverage> => {
    const { supabase } = context;
    const pid = data.property_id;
    const { today } = await loadPropertyDay(supabase, pid);
    const from = addDays(today, -(AVERAGE_DAYS - 1));
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(AVERAGE_DAYS - 1));
    // Both windows from one SQL call (per-day tallies), else from the marks as before.
    const tallies = await readDailyTallies(supabase, pid, prevFrom, today);
    let pct: number | null;
    let previousPct: number | null;
    if (tallies) {
      pct = pooledTallyPct(tallies, from, today);
      previousPct = pooledTallyPct(tallies, prevFrom, prevTo);
    } else {
      const [current, previous] = await Promise.all([
        readMarks(supabase, pid, from, today),
        readMarks(supabase, pid, prevFrom, prevTo),
      ]);
      pct = pooledPct(current);
      previousPct = pooledPct(previous);
    }
    return {
      from,
      to: today,
      pct,
      previousPct,
      deltaPp: pct != null && previousPct != null ? pct - previousPct : null,
    };
  });
