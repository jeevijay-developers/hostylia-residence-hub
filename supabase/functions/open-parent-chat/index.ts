// B8 (Mobile v2 backend contract): open-parent-chat.
//
// POST { student_id }
//   -> 200 { ok: true, conversation_id, created, warden_count }
//   -> 403 CHAT_NOT_LINKED | 404 STUDENT_NOT_FOUND | 400 VALIDATION_FAILED | 401 | 429 | 500
//
// Ports web openParentWardenConversation (src/lib/messaging.functions.ts); keep both in step. Web reads
// the student and the link through the caller's RLS, which needs student_guardians.can_view_child_profile.
// Per the contract this function does NOT depend on that flag: the link check runs with the service role
// and requires exactly what can_access_conversation() requires of a PARENT participant:
//   student_guardians.unlinked_at is null AND student_guardians.portal_access_enabled
//   AND guardians.profile_id = caller AND guardians.deleted_at is null AND guardians.portal_access_enabled
// so a parent this function admits can also read the conversation afterwards.
//
// Then, as web: find the OPEN PARENT_WARDEN conversation for (tenant, property, student) or create it
// (a concurrent create hits conversations_open_parent_warden_per_student_uidx and is re-selected), add
// the caller as PARENT, and add every active WARDEN assigned to the property (or tenant-wide) as WARDEN.
// Web does not add Hostel Admins (they read every conversation through conversations_admin_manage) and
// has no warden-initiated "open chat for a student" path, so neither does this function.
// Deviation from web, per the contract's "active": revoked role assignments are skipped.
//
// Sending messages and marking read stay direct RLS (messages insert, own participant last_read_at).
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
} from "../_shared/http.ts";

const LOG = "open-parent-chat";
const RATE_LIMIT = 30;
const RATE_WINDOW_SECONDS = 600;

const requestSchema = z.object({ student_id: z.string().uuid() });

interface Student {
  id: string;
  tenant_id: string;
  property_id: string;
  full_name: string;
  deleted_at: string | null;
}

/** Live link from the caller (as a portal-enabled guardian) to the student. Returns its tenant. */
async function findLinkTenant(
  admin: SupabaseClient,
  userId: string,
  studentId: string,
): Promise<string | null> {
  const { data, error } = await admin
    .from("student_guardians")
    .select("tenant_id, guardians!inner(id)")
    .eq("student_id", studentId)
    .is("unlinked_at", null)
    .eq("portal_access_enabled", true)
    .eq("guardians.profile_id", userId)
    .is("guardians.deleted_at", null)
    .eq("guardians.portal_access_enabled", true)
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as { tenant_id: string }[])[0];
  return row ? String(row.tenant_id) : null;
}

async function findOpenConversation(admin: SupabaseClient, s: Student): Promise<string | null> {
  const { data, error } = await admin
    .from("conversations")
    .select("id")
    .eq("tenant_id", s.tenant_id)
    .eq("property_id", s.property_id)
    .eq("student_id", s.id)
    .eq("conversation_type", "PARENT_WARDEN")
    .eq("status", "OPEN")
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as { id: string }[])[0];
  return row ? String(row.id) : null;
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
    const studentId = parsed.data.student_id;

    const admin = adminClient();
    const limit = await checkRateLimit(
      admin,
      `open-chat:${userId}`,
      RATE_LIMIT,
      RATE_WINDOW_SECONDS,
    );
    if (limit === "error") return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    if (limit === "limited") {
      return fail(
        429,
        "RATE_LIMITED",
        "Too many requests. Wait a few minutes and try again.",
        cors,
      );
    }

    // 1. Link check first, so nothing about an unlinked student is revealed.
    const linkTenant = await findLinkTenant(admin, userId, studentId);
    if (!linkTenant) {
      return fail(403, "CHAT_NOT_LINKED", "You are not linked to this student", cors);
    }

    // 2. The student must be live (and in the link's tenant).
    const { data: sRow, error: sErr } = await admin
      .from("students")
      .select("id, tenant_id, property_id, full_name, deleted_at")
      .eq("id", studentId)
      .maybeSingle();
    if (sErr) throw sErr;
    const student = sRow as Student | null;
    if (!student || student.deleted_at || String(student.tenant_id) !== linkTenant) {
      return fail(404, "STUDENT_NOT_FOUND", "Student not found", cors);
    }

    // 3. Find or create the OPEN PARENT_WARDEN conversation.
    let conversationId = await findOpenConversation(admin, student);
    let created = false;
    if (!conversationId) {
      const { data: ins, error: cErr } = await admin
        .from("conversations")
        .insert({
          tenant_id: student.tenant_id,
          property_id: student.property_id,
          conversation_type: "PARENT_WARDEN",
          student_id: student.id,
          subject: `Chat about ${student.full_name}`,
          created_by: userId,
        })
        .select("id")
        .single();
      if (cErr) {
        if (cErr.code !== "23505") throw cErr;
        // Another request created it first (conversations_open_parent_warden_per_student_uidx).
        conversationId = await findOpenConversation(admin, student);
        if (!conversationId) throw cErr;
      } else {
        conversationId = String((ins as { id: string }).id);
        created = true;
      }
    }

    // 4. The caller as PARENT.
    const { error: pErr } = await admin.from("conversation_participants").upsert(
      {
        tenant_id: student.tenant_id,
        conversation_id: conversationId,
        user_id: userId,
        participant_role: "PARENT",
      },
      { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
    );
    if (pErr) throw pErr;

    // 5. Every active warden of the property (or tenant-wide) as WARDEN.
    const { data: wRows, error: wErr } = await admin
      .from("role_assignments")
      .select("user_id")
      .eq("tenant_id", student.tenant_id)
      .eq("role", "WARDEN")
      .eq("is_active", true)
      .is("revoked_at", null)
      .or(`property_id.is.null,property_id.eq.${student.property_id}`);
    if (wErr) throw wErr;
    const wardenIds = [
      ...new Set(
        ((wRows ?? []) as { user_id: string | null }[])
          .map((w) => w.user_id)
          .filter((id): id is string => !!id && id !== userId),
      ),
    ];
    if (wardenIds.length > 0) {
      const { error: upErr } = await admin.from("conversation_participants").upsert(
        wardenIds.map((uid) => ({
          tenant_id: student.tenant_id,
          conversation_id: conversationId,
          user_id: uid,
          participant_role: "WARDEN",
        })),
        { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
      );
      if (upErr) throw upErr;
    }

    return ok({ conversation_id: conversationId, created, warden_count: wardenIds.length }, cors);
  } catch (e) {
    const err = e as { code?: string; message?: string } | null;
    console.error(`[${LOG}] failed`, err?.code, err?.message ?? e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
});
