// B7 (Mobile v2 backend contract): publish-notice.
//
// POST { action, ...fields }   (V2-BACKEND-CONTRACT.md §B7)
//   publish | edit | archive | restore | cancel | delete
//   audience_blocks | audience_search | audience_preview | channel_availability
//
// Ports, and must stay in step with:
//   src/lib/notice.functions.ts           publishNotice, editNotice, archiveNotice, restoreNotice,
//                                         cancelNotice, deleteNotice, getNoticeChannelAvailability
//   src/lib/notice-audience.functions.ts  listNoticeAudienceBlocks, searchNoticeAudienceStudents,
//                                         previewNoticeAudience
//   src/lib/notice-audience.server.ts     assertPropertyInTenant, assertNoticeAudienceAccess,
//                                         resolveCustomAudience, searchEligibleStudents,
//                                         listAudienceBlocks
//   src/lib/notice-defaults.ts            NOTICE_CHANNELS, NOTICE_CATEGORIES, withInApp
//   src/lib/notice-audience.constants.ts  MAX_CUSTOM_STUDENTS, MAX_CUSTOM_BLOCKS
// Same Zod rules, same permission checks (can_manage_notices for the property, which already
// excludes block-scoped wardens; has_tenant_role HOSTEL_ADMIN/WARDEN or super admin for the provider
// status), same phase rules. The web server functions write no audit row for notices and neither
// does this function.
//
// Differences from web, all required by the contract:
//   - publish is idempotent: idempotency_key -> notices.client_request_id (replay returns the original).
//   - publish never fans out itself. The notice is written as SCHEDULED (CUSTOM: DRAFT -> recipients ->
//     SCHEDULED), then, for publish_now, public.fn_publish_notice_now(notice_id) publishes it and fans
//     it out on every channel through the same SQL path the 5-minute cron uses
//     (fn_fanout_notice -> fn_enqueue_in_app_notification / fn_dispatch_notification). If that RPC is
//     not deployed yet, the notice stays SCHEDULED and the cron delivers it.
//   - edit with publish_now also calls fn_publish_notice_now (web waits for the cron).
//   - publish checks can_manage_notices for every audience (web relied on the RLS insert policy for
//     non-CUSTOM audiences; same rule, clearer error).
//   - channel availability is read from _shared/provider-status.ts directly: the exact function
//     send-notification's provider_status action returns, with the same project secrets.
//
// Identity: only from the bearer JWT. Writes to notices / notice_recipients (publish) go through the
// caller's JWT client so the RLS policies stay the boundary. The service role is used only where web
// uses supabaseAdmin: property-in-tenant check, audience resolution, recipient replacement on edit,
// plus fn_publish_notice_now and check_rate_limit.
//
// verify_jwt = true (default).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  checkRateLimit,
  fail,
  GENERIC_ERROR,
  getCaller,
  ok,
  readJsonBody,
  SIGN_IN_AGAIN,
  validationFailed,
  type Cors,
} from "../_shared/http.ts";
import { channelAvailability } from "../_shared/provider-status.ts";

const LOG = "publish-notice";
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 600;

// ---------------------------------------------------------------------------------------------------
// Shared vocabulary (notice-defaults.ts, notice-audience.constants.ts)
// ---------------------------------------------------------------------------------------------------

const MAX_CUSTOM_STUDENTS = 1000;
const MAX_CUSTOM_BLOCKS = 100;

const NOTICE_CHANNELS = ["IN_APP", "WHATSAPP", "EMAIL", "SMS"] as const;
type NoticeChannel = (typeof NOTICE_CHANNELS)[number];

const NOTICE_CATEGORIES = [
  "GENERAL",
  "MESS",
  "MAINTENANCE",
  "ACADEMIC",
  "FACILITIES",
  "EVENT",
  "EMERGENCY",
] as const;

const NOTICE_AUDIENCES = [
  "ALL",
  "STUDENTS",
  "PARENTS",
  "WARDENS",
  "ACCOUNTANTS",
  "CUSTOM",
] as const;

/** In-app always included, in display order (web withInApp). */
function withInApp(channels: readonly string[]): NoticeChannel[] {
  return NOTICE_CHANNELS.filter((c) => c === "IN_APP" || channels.includes(c));
}

/** Eligible = a current resident: matches the notice_recipients validation trigger. */
const ELIGIBLE_STUDENT_STATUSES = ["ACTIVE", "NOTICE_GIVEN"];
/** A student belongs to a block through their open, residing allocation. */
const RESIDENT_ALLOCATION_STATUSES = ["ACTIVE", "NOTICE_GIVEN", "MOVE_OUT_INSPECTION"];
const CHUNK = 150;

// ---------------------------------------------------------------------------------------------------
// Request schemas (same rules as the web validators)
// ---------------------------------------------------------------------------------------------------

const channelsSchema = z
  .array(z.enum(["IN_APP", "SMS", "WHATSAPP", "EMAIL"]))
  .min(1)
  .transform(withInApp);

const scope = {
  tenant_id: z.string().uuid(),
  property_id: z.string().uuid(),
};

const publishSchema = z.object({
  action: z.literal("publish"),
  ...scope,
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(3).max(4000),
  priority: z.enum(["NORMAL", "IMPORTANT", "URGENT"]).default("NORMAL"),
  category: z.enum(NOTICE_CATEGORIES).default("GENERAL"),
  audience_type: z.enum(NOTICE_AUDIENCES).default("ALL"),
  channels: channelsSchema,
  publish_at: z.string().datetime().optional().nullable(),
  expires_at: z.string().datetime().optional().nullable(),
  publish_now: z.boolean().default(true),
  custom_student_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_STUDENTS).default([]),
  custom_block_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_BLOCKS).default([]),
  idempotency_key: z.string().uuid(),
});

const editSchema = z.object({
  action: z.literal("edit"),
  notice_id: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(3).max(4000),
  priority: z.enum(["NORMAL", "IMPORTANT", "URGENT"]),
  category: z.enum(NOTICE_CATEGORIES).optional(),
  audience_type: z.enum(NOTICE_AUDIENCES).optional(),
  custom_recipients: z
    .object({
      student_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_STUDENTS).default([]),
      block_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_BLOCKS).default([]),
    })
    .optional(),
  channels: channelsSchema.optional(),
  publish_now: z.boolean().optional(),
  publish_at: z.string().datetime().nullable().optional(),
  // undefined = unchanged, null = no expiry.
  expires_at: z.string().datetime().nullable().optional(),
});

const noticeIdOnly = { notice_id: z.string().uuid() };

const requestSchema = z.discriminatedUnion("action", [
  publishSchema,
  editSchema,
  z.object({ action: z.literal("archive"), ...noticeIdOnly }),
  z.object({
    action: z.literal("restore"),
    ...noticeIdOnly,
    expires_at: z.string().datetime().nullable().default(null),
    publish_at: z.string().datetime().nullable().optional(),
  }),
  z.object({ action: z.literal("cancel"), ...noticeIdOnly }),
  z.object({ action: z.literal("delete"), ...noticeIdOnly }),
  z.object({ action: z.literal("audience_blocks"), ...scope }),
  z.object({ action: z.literal("audience_search"), ...scope, q: z.string().max(100).default("") }),
  z.object({
    action: z.literal("audience_preview"),
    ...scope,
    student_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_STUDENTS).default([]),
    block_ids: z.array(z.string().uuid()).max(MAX_CUSTOM_BLOCKS).default([]),
  }),
  z.object({ action: z.literal("channel_availability"), tenant_id: z.string().uuid() }),
]);

type PublishInput = z.infer<typeof publishSchema>;
type EditInput = z.infer<typeof editSchema>;

// ---------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------

/** A failure whose message is safe to show (web's thrown messages). */
class NoticeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const forbidden = (m: string) => new NoticeError(403, "NOTICE_FORBIDDEN", m);
const audienceInvalid = (m: string) => new NoticeError(422, "NOTICE_AUDIENCE_INVALID", m);
const timeInvalid = (m: string) => new NoticeError(422, "NOTICE_TIME_INVALID", m);
const phaseLocked = (m: string) => new NoticeError(409, "NOTICE_PHASE_LOCKED", m);

interface DbError {
  code?: string;
  message: string;
}

/** A database error that is not one of ours: logged, generic to the caller. */
function internal(where: string, error: DbError): NoticeError {
  console.error(`[${LOG}] ${where} failed`, error.code, error.message);
  return new NoticeError(500, "INTERNAL", GENERIC_ERROR);
}

/**
 * Maps a write error: an RLS refusal is a permission error, a 22023 from the notices guard trigger
 * ("A notice that has already expired cannot be published.") is a timing error with its own message.
 */
function writeError(where: string, error: DbError): NoticeError {
  if (error.code === "42501") {
    return forbidden("You do not have permission to send notices for this property");
  }
  if (error.code === "22023") return timeInvalid(error.message);
  return internal(where, error);
}

// ---------------------------------------------------------------------------------------------------
// Audience (notice-audience.server.ts)
// ---------------------------------------------------------------------------------------------------

interface AudienceStudent {
  id: string;
  full_name: string;
  admission_number: string;
  profile_id: string | null;
  phone: string | null;
  email: string | null;
  block_id: string | null;
  block_name: string | null;
}
type StudentRow = Omit<AudienceStudent, "block_id" | "block_name">;

interface ResolvedAudience {
  students: AudienceStudent[];
  individual: number;
  fromBlocks: number;
  duplicates: number;
}

const STUDENT_COLUMNS = "id, full_name, admission_number, profile_id, phone, email";

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function assertPropertyInTenant(
  admin: SupabaseClient,
  tenantId: string,
  propertyId: string,
): Promise<void> {
  const { data, error } = await admin
    .from("properties")
    .select("id")
    .eq("id", propertyId)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) throw internal("property check", error);
  if (!data) throw forbidden("Property not found for this account");
}

/** Exactly who the notices INSERT policy allows (can_manage_notices), for a property of the tenant. */
async function assertNoticeAudienceAccess(
  userClient: SupabaseClient,
  admin: SupabaseClient,
  userId: string,
  tenantId: string,
  propertyId: string,
): Promise<void> {
  await assertPropertyInTenant(admin, tenantId, propertyId);
  const { data: allowed, error } = await userClient.rpc("can_manage_notices", {
    _user_id: userId,
    _tenant_id: tenantId,
    _property_id: propertyId,
  });
  if (error) throw internal("can_manage_notices", error);
  if (allowed !== true) {
    throw forbidden("You do not have permission to send notices for this property");
  }
}

async function fetchBlockNames(
  admin: SupabaseClient,
  tenantId: string,
  propertyId: string,
  blockIds: string[],
  selectableOnly = false,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const part of chunks(blockIds)) {
    let query = admin
      .from("blocks")
      .select("id, name")
      .eq("tenant_id", tenantId)
      .eq("property_id", propertyId)
      .in("id", part);
    if (selectableOnly) query = query.is("deleted_at", null).eq("status", "ACTIVE");
    const { data, error } = await query;
    if (error) throw internal("blocks read", error);
    for (const b of (data ?? []) as { id: string; name: string }[]) names.set(b.id, b.name);
  }
  return names;
}

async function fetchEligibleStudents(
  admin: SupabaseClient,
  tenantId: string,
  propertyId: string,
  ids: string[],
): Promise<Map<string, StudentRow>> {
  const found = new Map<string, StudentRow>();
  for (const part of chunks(ids)) {
    const { data, error } = await admin
      .from("students")
      .select(STUDENT_COLUMNS)
      .eq("tenant_id", tenantId)
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .in("status", ELIGIBLE_STUDENT_STATUSES)
      .in("id", part);
    if (error) throw internal("students read", error);
    for (const s of (data ?? []) as StudentRow[]) found.set(s.id, s);
  }
  return found;
}

async function fetchStudentBlocks(
  admin: SupabaseClient,
  tenantId: string,
  propertyId: string,
  studentIds: string[],
): Promise<Map<string, string | null>> {
  const byStudent = new Map<string, string | null>();
  for (const part of chunks(studentIds)) {
    const { data, error } = await admin
      .from("allocations")
      .select("student_id, block_id")
      .eq("tenant_id", tenantId)
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .in("status", RESIDENT_ALLOCATION_STATUSES)
      .in("student_id", part);
    if (error) throw internal("allocations read", error);
    for (const a of (data ?? []) as { student_id: string; block_id: string | null }[]) {
      byStudent.set(a.student_id, a.block_id);
    }
  }
  return byStudent;
}

async function fetchStudentIdsInBlocks(
  admin: SupabaseClient,
  tenantId: string,
  propertyId: string,
  blockIds: string[],
): Promise<string[]> {
  const ids = new Set<string>();
  for (const part of chunks(blockIds)) {
    const { data, error } = await admin
      .from("allocations")
      .select("student_id")
      .eq("tenant_id", tenantId)
      .eq("property_id", propertyId)
      .is("deleted_at", null)
      .in("status", RESIDENT_ALLOCATION_STATUSES)
      .in("block_id", part);
    if (error) throw internal("allocations read", error);
    for (const a of (data ?? []) as { student_id: string }[]) ids.add(a.student_id);
  }
  return [...ids];
}

/** STRICT validation + block expansion + de-duplication (web resolveCustomAudience). */
async function resolveCustomAudience(
  admin: SupabaseClient,
  args: { tenantId: string; propertyId: string; studentIds: string[]; blockIds: string[] },
): Promise<ResolvedAudience> {
  const { tenantId, propertyId } = args;
  const studentIds = [...new Set(args.studentIds)];
  const blockIds = [...new Set(args.blockIds)];
  if (studentIds.length === 0 && blockIds.length === 0) {
    throw audienceInvalid("Select at least one student or block");
  }
  if (studentIds.length > MAX_CUSTOM_STUDENTS || blockIds.length > MAX_CUSTOM_BLOCKS) {
    throw audienceInvalid(
      `Too many recipients selected (maximum ${MAX_CUSTOM_STUDENTS} students and ${MAX_CUSTOM_BLOCKS} blocks)`,
    );
  }

  const blockNames = await fetchBlockNames(admin, tenantId, propertyId, blockIds, true);
  if (blockNames.size !== blockIds.length) {
    throw audienceInvalid("One or more selected blocks are invalid or outside this property");
  }

  const individual = await fetchEligibleStudents(admin, tenantId, propertyId, studentIds);
  if (individual.size !== studentIds.length) {
    throw audienceInvalid(
      "One or more selected students are invalid, no longer eligible, or outside this property",
    );
  }

  const blockStudentIds = await fetchStudentIdsInBlocks(admin, tenantId, propertyId, blockIds);
  const fromBlocks = await fetchEligibleStudents(admin, tenantId, propertyId, blockStudentIds);

  const merged = new Map(individual);
  let duplicates = 0;
  for (const [id, s] of fromBlocks) {
    if (merged.has(id)) {
      if (individual.has(id)) duplicates++;
    } else merged.set(id, s);
  }

  const blockOf = await fetchStudentBlocks(admin, tenantId, propertyId, [...merged.keys()]);
  const missingNames = [...new Set([...blockOf.values()].filter((b): b is string => !!b))].filter(
    (b) => !blockNames.has(b),
  );
  if (missingNames.length > 0) {
    for (const [id, name] of await fetchBlockNames(admin, tenantId, propertyId, missingNames)) {
      blockNames.set(id, name);
    }
  }

  const students: AudienceStudent[] = [...merged.values()].map((s) => {
    const blockId = blockOf.get(s.id) ?? null;
    return {
      ...s,
      block_id: blockId,
      block_name: blockId ? (blockNames.get(blockId) ?? null) : null,
    };
  });
  return { students, individual: individual.size, fromBlocks: fromBlocks.size, duplicates };
}

async function searchEligibleStudents(
  admin: SupabaseClient,
  args: { tenantId: string; propertyId: string; q: string; limit: number },
): Promise<AudienceStudent[]> {
  // The text goes into a PostgREST filter: drop characters that have meaning there.
  const clean = args.q
    .replace(/[,()%*\\"]/g, " ")
    .trim()
    .slice(0, 60);
  let query = admin
    .from("students")
    .select(STUDENT_COLUMNS)
    .eq("tenant_id", args.tenantId)
    .eq("property_id", args.propertyId)
    .is("deleted_at", null)
    .in("status", ELIGIBLE_STUDENT_STATUSES);
  if (clean) query = query.or(`full_name.ilike.%${clean}%,admission_number.ilike.%${clean}%`);
  const { data, error } = await query.order("full_name", { ascending: true }).limit(args.limit);
  if (error) throw internal("student search", error);
  const rows = (data ?? []) as StudentRow[];
  const blockOf = await fetchStudentBlocks(
    admin,
    args.tenantId,
    args.propertyId,
    rows.map((r) => r.id),
  );
  const blockIds = [...new Set([...blockOf.values()].filter((b): b is string => !!b))];
  const names = await fetchBlockNames(admin, args.tenantId, args.propertyId, blockIds);
  return rows.map((s) => {
    const blockId = blockOf.get(s.id) ?? null;
    return { ...s, block_id: blockId, block_name: blockId ? (names.get(blockId) ?? null) : null };
  });
}

async function listAudienceBlocks(
  admin: SupabaseClient,
  args: { tenantId: string; propertyId: string },
): Promise<{ id: string; name: string; student_count: number }[]> {
  const { data: blocks, error } = await admin
    .from("blocks")
    .select("id, name")
    .eq("tenant_id", args.tenantId)
    .eq("property_id", args.propertyId)
    .is("deleted_at", null)
    .eq("status", "ACTIVE")
    .order("display_order", { ascending: true });
  if (error) throw internal("blocks list", error);
  const list = (blocks ?? []) as { id: string; name: string }[];
  const counts = new Map<string, number>();
  if (list.length > 0) {
    const { data: allocs, error: aErr } = await admin
      .from("allocations")
      .select("student_id, block_id")
      .eq("tenant_id", args.tenantId)
      .eq("property_id", args.propertyId)
      .is("deleted_at", null)
      .in("status", RESIDENT_ALLOCATION_STATUSES)
      .in(
        "block_id",
        list.map((b) => b.id),
      );
    if (aErr) throw internal("allocations read", aErr);
    const rows = (allocs ?? []) as { student_id: string; block_id: string | null }[];
    const eligible = await fetchEligibleStudents(admin, args.tenantId, args.propertyId, [
      ...new Set(rows.map((a) => a.student_id)),
    ]);
    for (const a of rows) {
      if (a.block_id && eligible.has(a.student_id)) {
        counts.set(a.block_id, (counts.get(a.block_id) ?? 0) + 1);
      }
    }
  }
  return list.map((b) => ({ id: b.id, name: b.name, student_count: counts.get(b.id) ?? 0 }));
}

// ---------------------------------------------------------------------------------------------------
// Channels (notice.functions.ts loadChannelAvailability / assertNoticeStaff / assertChannelsAvailable)
// ---------------------------------------------------------------------------------------------------

interface ChannelState {
  available: boolean;
  reason: string | null;
}
type ChannelMap = Record<NoticeChannel, ChannelState>;

const EXTERNAL_CHANNELS = ["SMS", "WHATSAPP", "EMAIL"] as const;
const CHANNEL_LABEL: Record<NoticeChannel, string> = {
  IN_APP: "In-app",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
};

function allExternalUnavailable(reason: string): ChannelMap {
  return {
    IN_APP: { available: true, reason: null },
    SMS: { available: false, reason },
    WHATSAPP: { available: false, reason },
    EMAIL: { available: false, reason },
  };
}

/** Booleans and short reasons only; never a variable name or secret. */
function loadChannelAvailability(): ChannelMap {
  try {
    const channels = channelAvailability("notice_broadcast");
    const out = allExternalUnavailable("Provider not configured");
    for (const ch of EXTERNAL_CHANNELS) {
      const c = channels[ch];
      const available = c.available === true;
      out[ch] = {
        available,
        reason: available
          ? null
          : typeof c.reason === "string" && c.reason.length > 0
            ? c.reason.slice(0, 200)
            : "Provider not configured",
      };
    }
    return out;
  } catch (e) {
    console.error(`[${LOG}] provider status failed`, e instanceof Error ? e.message : e);
    return allExternalUnavailable("Could not verify provider status");
  }
}

async function assertNoticeStaff(
  userClient: SupabaseClient,
  userId: string,
  tenantId: string,
): Promise<void> {
  for (const role of ["HOSTEL_ADMIN", "WARDEN"] as const) {
    const { data, error } = await userClient.rpc("has_tenant_role", {
      _user_id: userId,
      _tenant_id: tenantId,
      _role: role,
    });
    if (error) throw internal("has_tenant_role", error);
    if (data === true) return;
  }
  const { data: isSuper } = await userClient.rpc("is_super_admin", { _user_id: userId });
  if (isSuper !== true) throw forbidden("You do not have permission to manage notices");
}

async function assertChannelsAvailable(
  userClient: SupabaseClient,
  userId: string,
  tenantId: string,
  channels: NoticeChannel[],
): Promise<void> {
  const external = channels.filter((c) => c !== "IN_APP");
  if (external.length === 0) return;
  await assertNoticeStaff(userClient, userId, tenantId);
  const availability = loadChannelAvailability();
  const blocked = external.filter((c) => !availability[c].available);
  if (blocked.length > 0) {
    const list = blocked
      .map((c) => `${CHANNEL_LABEL[c]} (${availability[c].reason ?? "unavailable"})`)
      .join(", ");
    const them = blocked.length > 1 ? "them" : "it";
    throw new NoticeError(
      422,
      "NOTICE_CHANNEL_UNAVAILABLE",
      `Cannot send via ${list}. Deselect ${them} or ask your administrator to configure the provider.`,
    );
  }
}

// ---------------------------------------------------------------------------------------------------
// Publish now (fn_publish_notice_now, migration 20261208091000_notice_publish_now.sql)
// ---------------------------------------------------------------------------------------------------

const countsSchema = z.object({
  in_app: z.number().int().nonnegative(),
  sms: z.number().int().nonnegative(),
  whatsapp: z.number().int().nonnegative(),
  email: z.number().int().nonnegative(),
});
type Delivered = z.infer<typeof countsSchema>;

const publishNowResultSchema = z
  .object({ published: z.boolean(), delivered: z.unknown().optional() })
  .passthrough();

/**
 * Publishes a due SCHEDULED notice now and fans it out (service role only). Never throws: if the RPC is
 * missing or fails, the notice stays SCHEDULED with publish_at <= now() and the 5-minute cron
 * (fn_publish_scheduled_notices) delivers it.
 */
async function publishNow(
  admin: SupabaseClient,
  noticeId: string,
): Promise<{ published: boolean; delivered: Delivered | null }> {
  const { data, error } = await admin.rpc("fn_publish_notice_now", { p_notice_id: noticeId });
  if (error) {
    console.error(
      `[${LOG}] fn_publish_notice_now failed; cron will deliver`,
      error.code,
      error.message,
    );
    return { published: false, delivered: null };
  }
  const parsed = publishNowResultSchema.safeParse(data);
  if (!parsed.success) {
    console.error(`[${LOG}] unexpected fn_publish_notice_now shape`, parsed.error.message);
    return { published: false, delivered: null };
  }
  if (!parsed.data.published) return { published: false, delivered: null };
  // Counts either nested under `delivered` or at the top level of the result.
  const counts = countsSchema.safeParse(parsed.data.delivered ?? parsed.data);
  return { published: true, delivered: counts.success ? counts.data : null };
}

// ---------------------------------------------------------------------------------------------------
// Notice rows, phases, updates (notice.functions.ts)
// ---------------------------------------------------------------------------------------------------

type NoticePhase = "SCHEDULED" | "ACTIVE" | "ARCHIVED";
const PENDING_STATUSES = ["DRAFT", "SCHEDULED"];

function msOrNull(v: string | null | undefined): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

function noticePhase(
  n: { status: string; expires_at: string | null },
  now = Date.now(),
): NoticePhase {
  const expiry = msOrNull(n.expires_at);
  if (expiry !== null && expiry <= now) return "ARCHIVED";
  if (n.status === "PUBLISHED") return "ACTIVE";
  if (PENDING_STATUSES.includes(n.status)) return "SCHEDULED";
  return "ARCHIVED";
}

interface StoredNotice {
  id: string;
  tenant_id: string;
  property_id: string;
  status: string;
  audience_type: string;
  channels: string[];
  publish_at: string | null;
  published_at: string | null;
  expires_at: string | null;
}

const STORED_COLUMNS =
  "id, tenant_id, property_id, status, audience_type, channels, publish_at, published_at, expires_at";

const CHANGED_MESSAGE =
  "This notice could not be updated. It may have changed in the meantime, or you may not have permission to edit it.";

/** Read through RLS: a notice the caller may not see is "not found". */
async function loadNotice(userClient: SupabaseClient, id: string): Promise<StoredNotice> {
  const { data, error } = await userClient
    .from("notices")
    .select(STORED_COLUMNS)
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw internal("notice read", error);
  if (!data) throw new NoticeError(404, "NOTICE_NOT_FOUND", "Notice not found");
  return data as StoredNotice;
}

/** Applies `patch` through the caller's client; a write that RLS (or the guard) filters out is an error. */
async function updateNotice(
  userClient: SupabaseClient,
  id: string,
  patch: Record<string, unknown>,
  onlyStatuses?: string[],
): Promise<void> {
  let q = userClient.from("notices").update(patch).eq("id", id).is("deleted_at", null);
  if (onlyStatuses) q = q.in("status", onlyStatuses);
  const { data, error } = await q.select("id");
  if (error) throw writeError("notice update", error);
  if (!data || data.length === 0) throw new NoticeError(409, "NOTICE_CHANGED", CHANGED_MESSAGE);
}

async function listRecipientIds(client: SupabaseClient, noticeId: string): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client
      .from("notice_recipients")
      .select("student_id")
      .eq("notice_id", noticeId)
      .range(from, from + 999);
    if (error) {
      console.error(`[${LOG}] recipients read failed`, error.code, error.message);
      throw new NoticeError(
        500,
        "INTERNAL",
        "Could not read the notice's recipient list. Please try again.",
      );
    }
    const rows = (data ?? []) as { student_id: string }[];
    for (const r of rows) ids.push(r.student_id);
    if (rows.length < 1000) return ids;
  }
}

/** New rows first, then stale ones removed (web replaceRecipients; service role as web). */
async function replaceRecipients(
  admin: SupabaseClient,
  notice: StoredNotice,
  studentIds: string[],
): Promise<void> {
  const keep = new Set(studentIds);
  const rows = studentIds.map((sid) => ({
    notice_id: notice.id,
    student_id: sid,
    tenant_id: notice.tenant_id,
    property_id: notice.property_id,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("notice_recipients").upsert(rows.slice(i, i + 500), {
      onConflict: "notice_id,student_id",
      ignoreDuplicates: true,
    });
    if (error) {
      console.error(`[${LOG}] recipients upsert failed`, error.code, error.message);
      throw new NoticeError(
        500,
        "INTERNAL",
        "Could not save the new recipient list. Please try again.",
      );
    }
  }
  const stale = (await listRecipientIds(admin, notice.id)).filter((sid) => !keep.has(sid));
  for (let i = 0; i < stale.length; i += 200) {
    const { error } = await admin
      .from("notice_recipients")
      .delete()
      .eq("notice_id", notice.id)
      .in("student_id", stale.slice(i, i + 200));
    if (error) {
      console.error(`[${LOG}] recipients delete failed`, error.code, error.message);
      throw new NoticeError(
        500,
        "INTERNAL",
        "Could not update the recipient list. Please try again.",
      );
    }
  }
}

const sameChannels = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((c) => b.includes(c));

// ---------------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------------

interface Ctx {
  userId: string;
  user: SupabaseClient;
  admin: SupabaseClient;
}

type Result = Record<string, unknown>;

interface ReplayRow {
  id: string;
  property_id: string;
  title: string;
  body: string;
  audience_type: string;
  status: string;
}

/** Inserts the resolved CUSTOM list through the caller's client ("notice recipients staff insert"). */
async function insertCustomRecipients(
  ctx: Ctx,
  noticeId: string,
  d: PublishInput,
  students: AudienceStudent[],
  ignoreDuplicates: boolean,
): Promise<boolean> {
  const rows = students.map((s) => ({
    notice_id: noticeId,
    student_id: s.id,
    tenant_id: d.tenant_id,
    property_id: d.property_id,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    const { error } = ignoreDuplicates
      ? await ctx.user
          .from("notice_recipients")
          .upsert(part, { onConflict: "notice_id,student_id", ignoreDuplicates: true })
      : await ctx.user.from("notice_recipients").insert(part);
    if (error) {
      console.error(`[${LOG}] recipients insert failed`, error.code, error.message);
      return false;
    }
  }
  return true;
}

/** DRAFT (CUSTOM, list written) -> SCHEDULED, then publish now when asked. */
async function finishPublish(
  ctx: Ctx,
  noticeId: string,
  d: PublishInput,
  isDraft: boolean,
): Promise<{ status: string; delivered: Delivered | null }> {
  if (isDraft) await updateNotice(ctx.user, noticeId, { status: "SCHEDULED" }, ["DRAFT"]);
  if (!d.publish_now) return { status: "SCHEDULED", delivered: null };
  const res = await publishNow(ctx.admin, noticeId);
  if (res.published) return { status: "PUBLISHED", delivered: res.delivered };
  // Not published by us: the cron may have got there first, or it will on its next run.
  const { data } = await ctx.user.from("notices").select("status").eq("id", noticeId).maybeSingle();
  const status = (data as { status?: string } | null)?.status;
  return { status: status === "PUBLISHED" ? "PUBLISHED" : "SCHEDULED", delivered: null };
}

async function countRecipients(ctx: Ctx, noticeId: string): Promise<number | null> {
  const { count, error } = await ctx.user
    .from("notice_recipients")
    .select("student_id", { count: "exact", head: true })
    .eq("notice_id", noticeId);
  if (error) return null;
  return count ?? null;
}

async function handleReplay(
  ctx: Ctx,
  d: PublishInput,
  row: ReplayRow,
  customStudentIds: string[],
  customBlockIds: string[],
): Promise<Result> {
  if (
    row.property_id !== d.property_id ||
    row.title !== d.title ||
    row.body !== d.body ||
    row.audience_type !== d.audience_type
  ) {
    throw new NoticeError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This request was already used for a different notice.",
    );
  }
  if (row.status === "DRAFT" && row.audience_type === "CUSTOM") {
    // An earlier attempt stopped between the insert and the recipient list: finish it.
    const resolved = await resolveCustomAudience(ctx.admin, {
      tenantId: d.tenant_id,
      propertyId: d.property_id,
      studentIds: customStudentIds,
      blockIds: customBlockIds,
    });
    if (resolved.students.length === 0) {
      throw new NoticeError(
        422,
        "NOTICE_NO_RECIPIENTS",
        "The selected audience has no eligible recipients",
      );
    }
    if (!(await insertCustomRecipients(ctx, row.id, d, resolved.students, true))) {
      throw new NoticeError(
        500,
        "INTERNAL",
        "Could not save the recipient list, so the notice was not sent. Please try again.",
      );
    }
    const done = await finishPublish(ctx, row.id, d, true);
    return {
      notice_id: row.id,
      status: done.status,
      replayed: true,
      recipient_count: resolved.students.length,
      delivered: done.delivered,
    };
  }
  return {
    notice_id: row.id,
    status: replayStatus(row.status),
    replayed: true,
    recipient_count: row.audience_type === "CUSTOM" ? await countRecipients(ctx, row.id) : null,
    delivered: null,
  };
}

/**
 * The contract's status for a replayed publish: a notice that went out (even if it has expired since)
 * is PUBLISHED; one not sent yet is SCHEDULED. One cancelled since cannot be reported as either.
 */
function replayStatus(status: string): "PUBLISHED" | "SCHEDULED" {
  if (status === "PUBLISHED" || status === "EXPIRED") return "PUBLISHED";
  if (status === "SCHEDULED" || status === "DRAFT") return "SCHEDULED";
  throw new NoticeError(
    409,
    "NOTICE_CHANGED",
    "This notice was cancelled after it was created. Create a new notice instead.",
  );
}

async function findByClientRequest(ctx: Ctx, d: PublishInput): Promise<ReplayRow | null> {
  // The author always sees their own notices ("notices author or admin manage").
  const { data, error } = await ctx.user
    .from("notices")
    .select("id, property_id, title, body, audience_type, status")
    .eq("tenant_id", d.tenant_id)
    .eq("client_request_id", d.idempotency_key)
    .maybeSingle();
  if (error) throw internal("replay lookup", error);
  return (data as ReplayRow | null) ?? null;
}

async function publish(ctx: Ctx, d: PublishInput): Promise<Result> {
  const customStudentIds = [...new Set(d.custom_student_ids)];
  const customBlockIds = [...new Set(d.custom_block_ids)];

  // 1. Scope + permission: the property must belong to the tenant, and the caller must be allowed to
  //    manage notices for it (the same rule as the INSERT policy).
  await assertNoticeAudienceAccess(ctx.user, ctx.admin, ctx.userId, d.tenant_id, d.property_id);

  // 2. Replay.
  const existing = await findByClientRequest(ctx, d);
  if (existing) return handleReplay(ctx, d, existing, customStudentIds, customBlockIds);

  // 3. Audience.
  let custom: ResolvedAudience | null = null;
  if (d.audience_type === "CUSTOM") {
    custom = await resolveCustomAudience(ctx.admin, {
      tenantId: d.tenant_id,
      propertyId: d.property_id,
      studentIds: customStudentIds,
      blockIds: customBlockIds,
    });
    if (custom.students.length === 0) {
      throw new NoticeError(
        422,
        "NOTICE_NO_RECIPIENTS",
        "The selected audience has no eligible recipients",
      );
    }
  } else if (customStudentIds.length > 0 || customBlockIds.length > 0) {
    throw audienceInvalid("Recipients can only be selected for a custom audience");
  }

  // 4. Channels: refused up front when a provider cannot deliver.
  await assertChannelsAvailable(ctx.user, ctx.userId, d.tenant_id, d.channels);

  // 5. Timing.
  const now = Date.now();
  let publishMs = now;
  if (!d.publish_now) {
    const t = msOrNull(d.publish_at);
    if (t === null) throw timeInvalid("Choose a future time to send this notice");
    if (t <= now) throw timeInvalid("The schedule time must be in the future");
    publishMs = t;
  }
  if (d.expires_at) {
    const expiresMs = Date.parse(d.expires_at);
    if (expiresMs <= now) throw timeInvalid("The expiry time must be in the future");
    if (expiresMs <= publishMs) {
      throw timeInvalid("The expiry time must be after the scheduled publish time");
    }
  }

  // 6. Insert through the caller's client. CUSTOM starts as DRAFT so the cron never sees a half-written
  //    recipient list; the status goes last.
  const { data: inserted, error: insertError } = await ctx.user
    .from("notices")
    .insert({
      tenant_id: d.tenant_id,
      property_id: d.property_id,
      title: d.title,
      body: d.body,
      priority: d.priority,
      category: d.category,
      audience_type: d.audience_type,
      channels: d.channels,
      publish_at: new Date(publishMs).toISOString(),
      expires_at: d.expires_at ?? null,
      status: custom ? "DRAFT" : "SCHEDULED",
      created_by: ctx.userId,
      published_by: d.publish_now ? ctx.userId : null,
      client_request_id: d.idempotency_key,
    })
    .select("id")
    .single();
  if (insertError) {
    if (insertError.code === "23505") {
      // A concurrent request with the same key won the race.
      const raced = await findByClientRequest(ctx, d);
      if (raced) {
        return {
          notice_id: raced.id,
          status: replayStatus(raced.status),
          replayed: true,
          recipient_count: null,
          delivered: null,
        };
      }
    }
    throw writeError("notice insert", insertError);
  }
  const noticeId = String((inserted as { id: string }).id);

  if (custom) {
    if (!(await insertCustomRecipients(ctx, noticeId, d, custom.students, false))) {
      // Never leave a custom notice without its recipients. The key is released so a retry of the
      // same intent creates a fresh notice instead of replaying this cancelled one.
      await ctx.user
        .from("notices")
        .update({ status: "CANCELLED", client_request_id: null })
        .eq("id", noticeId);
      throw new NoticeError(
        500,
        "INTERNAL",
        "Could not save the recipient list, so the notice was not sent. Please try again.",
      );
    }
  }

  const done = await finishPublish(ctx, noticeId, d, custom !== null);
  return {
    notice_id: noticeId,
    status: done.status,
    replayed: false,
    recipient_count: custom ? custom.students.length : null,
    delivered: done.delivered,
  };
}

async function edit(ctx: Ctx, d: EditInput): Promise<Result> {
  const cur = await loadNotice(ctx.user, d.notice_id);
  const now = Date.now();
  const phase = noticePhase(cur, now);

  const audienceChange =
    d.audience_type !== undefined &&
    (d.audience_type !== cur.audience_type ||
      (d.audience_type === "CUSTOM" && d.custom_recipients !== undefined));
  const channelsChange = d.channels !== undefined && !sameChannels(d.channels, cur.channels);
  const curPublishMs = msOrNull(cur.publish_at);
  const scheduleChange =
    d.publish_now === true || (d.publish_at != null && msOrNull(d.publish_at) !== curPublishMs);
  const curExpiryMs = msOrNull(cur.expires_at);
  const expiryChange = d.expires_at !== undefined && msOrNull(d.expires_at) !== curExpiryMs;

  if ((audienceChange || channelsChange || scheduleChange) && phase !== "SCHEDULED") {
    throw phaseLocked(
      phase === "ACTIVE"
        ? "This notice has already been sent, so its audience, channels and publish time can no longer change."
        : "This notice is archived. Restore it before changing how it is sent.",
    );
  }
  if (expiryChange && phase === "ARCHIVED") {
    throw phaseLocked("This notice is archived. Use Restore to give it a new expiry.");
  }

  const patch: Record<string, unknown> = { title: d.title, body: d.body, priority: d.priority };
  if (d.category !== undefined) patch.category = d.category;

  let publishMs =
    phase === "SCHEDULED" ? curPublishMs : (msOrNull(cur.published_at) ?? curPublishMs);
  if (scheduleChange) {
    if (d.publish_now) {
      publishMs = now;
    } else {
      const t = msOrNull(d.publish_at);
      if (t === null || t <= now) throw timeInvalid("The schedule time must be in the future");
      publishMs = t;
    }
    patch.publish_at = new Date(publishMs).toISOString();
    patch.status = "SCHEDULED";
  }
  const expiryMs = expiryChange ? msOrNull(d.expires_at) : curExpiryMs;
  if (expiryChange) {
    if (expiryMs !== null && expiryMs <= now)
      throw timeInvalid("The expiry time must be in the future");
    patch.expires_at = d.expires_at ?? null;
  }
  if (
    (expiryChange || scheduleChange) &&
    expiryMs !== null &&
    publishMs !== null &&
    expiryMs <= publishMs
  ) {
    throw timeInvalid("The expiry time must be after the publish time");
  }

  if (channelsChange && d.channels) {
    await assertChannelsAvailable(ctx.user, ctx.userId, cur.tenant_id, d.channels);
    patch.channels = d.channels;
  }

  let newRecipients: string[] | null = null;
  if (audienceChange && d.audience_type) {
    if (d.audience_type === "CUSTOM") {
      const sel = d.custom_recipients;
      if (!sel || (sel.student_ids.length === 0 && sel.block_ids.length === 0)) {
        throw audienceInvalid("Choose the residents or blocks this notice is for");
      }
      await assertNoticeAudienceAccess(
        ctx.user,
        ctx.admin,
        ctx.userId,
        cur.tenant_id,
        cur.property_id,
      );
      const resolved = await resolveCustomAudience(ctx.admin, {
        tenantId: cur.tenant_id,
        propertyId: cur.property_id,
        studentIds: [...new Set(sel.student_ids)],
        blockIds: [...new Set(sel.block_ids)],
      });
      if (resolved.students.length === 0) {
        throw new NoticeError(
          422,
          "NOTICE_NO_RECIPIENTS",
          "The selected audience has no eligible recipients",
        );
      }
      newRecipients = resolved.students.map((s) => s.id);
    } else if (
      d.custom_recipients &&
      (d.custom_recipients.student_ids.length > 0 || d.custom_recipients.block_ids.length > 0)
    ) {
      throw audienceInvalid("Recipients can only be selected for a custom audience");
    }
    patch.audience_type = d.audience_type;
  }

  // While the recipient list changes, the publish time is written last.
  const schedulePatch: Record<string, unknown> = {};
  if (newRecipients && patch.publish_at !== undefined) {
    schedulePatch.publish_at = patch.publish_at;
    schedulePatch.status = patch.status;
    delete patch.publish_at;
    delete patch.status;
  }

  const guard =
    phase === "SCHEDULED" ? PENDING_STATUSES : phase === "ACTIVE" ? ["PUBLISHED"] : undefined;
  await updateNotice(ctx.user, cur.id, patch, guard);

  if (newRecipients) {
    try {
      await replaceRecipients(ctx.admin, cur, newRecipients);
    } catch (e) {
      if (cur.audience_type !== "CUSTOM") {
        // Never leave a custom notice without its list: put the previous audience back.
        await ctx.user
          .from("notices")
          .update({ audience_type: cur.audience_type })
          .eq("id", cur.id);
      }
      throw e;
    }
    if (schedulePatch.publish_at !== undefined) {
      await updateNotice(ctx.user, cur.id, schedulePatch, PENDING_STATUSES);
    }
  } else if (audienceChange && cur.audience_type === "CUSTOM") {
    // No longer a custom notice: its old list is unused. Best effort, as web.
    await ctx.admin.from("notice_recipients").delete().eq("notice_id", cur.id);
  }

  let publishedNow = false;
  if (scheduleChange && d.publish_now === true) {
    publishedNow = (await publishNow(ctx.admin, cur.id)).published;
  }

  return {
    recipient_count: newRecipients ? newRecipients.length : null,
    published_now: publishedNow,
  };
}

async function archive(ctx: Ctx, noticeId: string): Promise<Result> {
  const cur = await loadNotice(ctx.user, noticeId);
  const phase = noticePhase(cur);
  if (phase === "SCHEDULED") {
    await updateNotice(ctx.user, cur.id, { status: "CANCELLED" }, PENDING_STATUSES);
    return { archived_as: "CANCELLED" };
  }
  if (phase === "ACTIVE") {
    await updateNotice(
      ctx.user,
      cur.id,
      { status: "EXPIRED", expires_at: new Date().toISOString() },
      ["PUBLISHED"],
    );
    return { archived_as: "EXPIRED" };
  }
  throw new NoticeError(409, "NOTICE_ALREADY_ARCHIVED", "This notice is already archived");
}

async function restore(
  ctx: Ctx,
  d: { notice_id: string; expires_at: string | null; publish_at?: string | null },
): Promise<Result> {
  const cur = await loadNotice(ctx.user, d.notice_id);
  const now = Date.now();
  if (noticePhase(cur, now) !== "ARCHIVED") {
    throw new NoticeError(409, "NOTICE_NOT_ARCHIVED", "This notice is not archived");
  }
  const expiryMs = msOrNull(d.expires_at);
  if (expiryMs !== null && expiryMs <= now)
    throw timeInvalid("The new expiry time must be in the future");

  const wasPublished =
    cur.status === "PUBLISHED" || (cur.status === "EXPIRED" && cur.published_at !== null);
  if (wasPublished) {
    await updateNotice(ctx.user, cur.id, { status: "PUBLISHED", expires_at: d.expires_at }, [
      cur.status,
    ]);
    return { restored_to: "PUBLISHED" };
  }
  if (cur.status === "EXPIRED") {
    throw new NoticeError(
      409,
      "NOTICE_NOT_RESTORABLE",
      "This notice expired before it was ever sent, so it can't be restored. Create a new notice instead.",
    );
  }

  const publishMs = d.publish_at ? msOrNull(d.publish_at) : msOrNull(cur.publish_at);
  if (publishMs === null || publishMs <= now)
    throw timeInvalid("Choose a future time to send this notice");
  if (expiryMs !== null && expiryMs <= publishMs) {
    throw timeInvalid("The expiry time must be after the publish time");
  }
  if (cur.audience_type === "CUSTOM") {
    const ids = await listRecipientIds(ctx.user, cur.id);
    if (ids.length === 0) {
      throw new NoticeError(
        409,
        "NOTICE_NOT_RESTORABLE",
        "This custom notice has no saved recipients, so it can't be restored. Create a new notice instead.",
      );
    }
  }
  await updateNotice(
    ctx.user,
    cur.id,
    {
      status: "SCHEDULED",
      publish_at: new Date(publishMs).toISOString(),
      expires_at: d.expires_at,
    },
    [cur.status],
  );
  return { restored_to: "SCHEDULED" };
}

async function remove(ctx: Ctx, noticeId: string): Promise<Result> {
  const cur = await loadNotice(ctx.user, noticeId);
  const pending = noticePhase(cur) === "SCHEDULED";
  const patch: Record<string, unknown> = { deleted_at: new Date().toISOString() };
  if (pending) patch.status = "CANCELLED";
  await updateNotice(ctx.user, cur.id, patch, pending ? PENDING_STATUSES : undefined);
  return {};
}

async function cancel(ctx: Ctx, noticeId: string): Promise<Result> {
  const { data: rows, error } = await ctx.user
    .from("notices")
    .update({ status: "CANCELLED" })
    .eq("id", noticeId)
    .in("status", ["DRAFT", "SCHEDULED"])
    .select("id");
  if (error) throw writeError("notice cancel", error);
  if (!rows || rows.length === 0) {
    throw new NoticeError(
      409,
      "NOTICE_CHANGED",
      "This notice could not be cancelled. It may have been sent in the meantime, or you may not have permission to change it.",
    );
  }
  return {};
}

// ---------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------

async function run(ctx: Ctx, req: z.infer<typeof requestSchema>): Promise<Result> {
  switch (req.action) {
    case "publish":
      return publish(ctx, req);
    case "edit":
      return edit(ctx, req);
    case "archive":
      return archive(ctx, req.notice_id);
    case "restore":
      return restore(ctx, req);
    case "cancel":
      return cancel(ctx, req.notice_id);
    case "delete":
      return remove(ctx, req.notice_id);
    case "audience_blocks": {
      await assertNoticeAudienceAccess(
        ctx.user,
        ctx.admin,
        ctx.userId,
        req.tenant_id,
        req.property_id,
      );
      const blocks = await listAudienceBlocks(ctx.admin, {
        tenantId: req.tenant_id,
        propertyId: req.property_id,
      });
      return { blocks };
    }
    case "audience_search": {
      await assertNoticeAudienceAccess(
        ctx.user,
        ctx.admin,
        ctx.userId,
        req.tenant_id,
        req.property_id,
      );
      const students = await searchEligibleStudents(ctx.admin, {
        tenantId: req.tenant_id,
        propertyId: req.property_id,
        q: req.q,
        limit: 20,
      });
      // Only what the picker shows: no phone / email / profile id leaves the server.
      return {
        students: students.map((s) => ({
          id: s.id,
          full_name: s.full_name,
          admission_number: s.admission_number,
          block_id: s.block_id,
          block_name: s.block_name,
        })),
      };
    }
    case "audience_preview": {
      await assertNoticeAudienceAccess(
        ctx.user,
        ctx.admin,
        ctx.userId,
        req.tenant_id,
        req.property_id,
      );
      const r = await resolveCustomAudience(ctx.admin, {
        tenantId: req.tenant_id,
        propertyId: req.property_id,
        studentIds: req.student_ids,
        blockIds: req.block_ids,
      });
      return {
        count: r.students.length,
        individual: r.individual,
        from_blocks: r.fromBlocks,
        duplicates: r.duplicates,
      };
    }
    case "channel_availability": {
      await assertNoticeStaff(ctx.user, ctx.userId, req.tenant_id);
      return { channels: loadChannelAvailability() };
    }
  }
}

function respond(e: unknown, cors: Cors): Response {
  if (e instanceof NoticeError) return fail(e.status, e.code, e.message, cors);
  console.error(`[${LOG}] unhandled`, e instanceof Error ? e.message : e);
  return fail(500, "INTERNAL", GENERIC_ERROR, cors);
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "Use POST", cors);

  try {
    const caller = await getCaller(req);
    if (!caller) return fail(401, "UNAUTHORIZED", SIGN_IN_AGAIN, cors);
    const userId = caller.user.id;

    const raw = await readJsonBody(req);
    if (raw === null) return validationFailed("Request body must be JSON", cors);
    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) return validationFailed("Invalid request", cors, parsed.error);

    const admin = adminClient();
    if (parsed.data.action === "publish" || parsed.data.action === "edit") {
      const limit = await checkRateLimit(
        admin,
        `notice-write:${userId}`,
        RATE_LIMIT,
        RATE_WINDOW_SECONDS,
      );
      if (limit === "error") return fail(500, "INTERNAL", GENERIC_ERROR, cors);
      if (limit === "limited") {
        return fail(
          429,
          "RATE_LIMITED",
          "Too many notice changes. Wait a few minutes and try again.",
          cors,
        );
      }
    }

    const result = await run({ userId, user: caller.client, admin }, parsed.data);
    return ok(result, cors);
  } catch (e) {
    return respond(e, cors);
  }
});
