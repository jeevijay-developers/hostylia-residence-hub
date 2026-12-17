// B5 (Mobile v2 backend contract): post-login-link.
//
// POST {}                                   (same as { action: "self" })
// POST { action: "self" }
//   -> 200 { ok: true, applicant, guardians_linked, students_linked, student_link_reason }
// POST { action: "confirm_admission", student_id }
//   -> 200 { ok: true, student_id, profile_id, guardian_created }
//
// Identity: the caller is resolved ONLY from the bearer JWT (auth.getUser(token)); no user id is ever
// read from the body.
//
// action "self" ports the linking half of web resolvePostLoginDestination
// (src/lib/post-login.functions.ts) and linkGuardianProfileOnLogin (src/lib/parent-link.functions.ts):
// public-applicant link, guardian link by VERIFIED phone, student link by verified phone. It is all
// one service-role SQL call, public.fn_post_login_link(uid) (migration
// 20261208090600_post_login_link_and_activate_invites.sql), so matching runs on normalize_phone in SQL
// instead of scanning tables here. It never provisions a tenant and never activates invites (mobile
// calls rpc('fn_activate_my_invites') for that). Idempotent.
//
// action "confirm_admission" ports web confirmStudentAdmission (src/lib/student.functions.ts). Reads
// and authorization run with the CALLER's JWT (RLS + has_tenant_role / warden_can_write_scope); the
// service role is used only where web uses it: matching the account by Auth-VERIFIED contact
// (fn_match_verified_account, QA SEC-1; never public.profiles.email / phone), the cross-tenant
// "already linked elsewhere" check, the membership / role writes, the auth metadata read, and the
// audit row. Keep both implementations in step.
//
// Membership (QA BWR-5): the matched account's membership is only inserted ACTIVE or promoted from
// INVITED. A SUSPENDED / REVOKED one refuses with 409 MEMBERSHIP_BLOCKED before anything is written,
// the same rule as fn_post_login_link ('membership_blocked') and S4 fn_activate_my_invites.
//
// verify_jwt = true (default; no config.toml entry).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.2";
import { z } from "npm:zod@3.24.2";
import { corsHeaders } from "../_shared/cors.ts";
import {
  adminClient,
  checkRateLimit,
  dispatchNotification,
  fail,
  GENERIC_ERROR,
  getCaller,
  ok,
  readJsonBody,
  SIGN_IN_AGAIN,
  validationFailed,
  type Cors,
} from "../_shared/http.ts";

const RATE_LIMIT = 20;
const RATE_WINDOW_SECONDS = 600;

const requestSchema = z.preprocess(
  (raw) =>
    raw && typeof raw === "object" && !Array.isArray(raw) && !("action" in raw)
      ? { ...raw, action: "self" }
      : raw,
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("self") }),
    z.object({ action: z.literal("confirm_admission"), student_id: z.string().uuid() }),
  ]),
);

const linkResultSchema = z.object({
  applicant: z.record(z.unknown()),
  guardians_linked: z.number().int(),
  students_linked: z.number().int(),
  student_link_reason: z.string().nullable(),
  // B24 (D-TAKEOVER): a guardian row with this phone already belongs to another login; it was NOT
  // re-linked, a staff review was opened instead. Absent before B24 is applied.
  guardian_reviews_opened: z.number().int().optional(),
  guardian_review_pending: z.boolean().optional(),
});

const ACCOUNT_NOT_FOUND_MESSAGE =
  "No verified account uses this student's phone or email yet. Ask them to sign in once and verify their phone or email, then confirm again.";

const ACCOUNT_AMBIGUOUS_MESSAGE =
  "More than one account matches this student's contact details. Link it on the web after checking with the student.";

const MEMBERSHIP_BLOCKED_MESSAGE =
  "That account's access to this hostel is suspended. Restore it on the web first.";

/** SUSPENDED / REVOKED (or revoked_at set) membership: never reactivated by an admission. */
function isMembershipBlocked(membership: { status: unknown; revoked_at: unknown } | null): boolean {
  if (!membership) return false;
  return (
    membership.status === "SUSPENDED" ||
    membership.status === "REVOKED" ||
    Boolean(membership.revoked_at)
  );
}

/** Digits only, so "+91 98765-43210", "919876543210" and "9876543210" compare equal (web phoneDigits). */
function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** Web normalizeIndianPhone. */
function normalizeIndianPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.startsWith("+")) return trimmed;
  const digits = phoneDigits(trimmed);
  return digits.length === 10 ? `+91${digits}` : `+${digits}`;
}

async function linkSelf(userId: string, cors: Cors): Promise<Response> {
  const admin = adminClient();
  const { data, error } = await admin.rpc("fn_post_login_link", { p_user_id: userId });
  if (error) {
    console.error("[post-login-link] fn_post_login_link failed", error.code, error.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  const parsed = linkResultSchema.safeParse(data);
  if (!parsed.success) {
    console.error("[post-login-link] unexpected fn_post_login_link shape", parsed.error.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  return ok(parsed.data, cors);
}

/** fn_match_verified_account result (20261208092400_confirm_admission_verified_match.sql). */
const verifiedMatchSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("none") }),
  z.object({ status: z.literal("ok"), profile_id: z.string().uuid() }),
  z.object({ status: z.literal("ambiguous"), count: z.number().int() }),
]);
type VerifiedMatch = z.infer<typeof verifiedMatchSchema>;

/**
 * QA SEC-1: the login to link, matched ONLY on identifiers Supabase Auth verified (auth.users
 * email_confirmed_at / phone_confirmed_at, normalize_phone), never on public.profiles.email / phone,
 * which every user can set on their own profile without verifying them. More than one verified login
 * is 'ambiguous' and nothing is linked. Same function as web confirmStudentAdmission. null = lookup failed.
 */
async function matchVerifiedAccount(
  admin: SupabaseClient,
  email: string | null,
  phone: string | null,
): Promise<VerifiedMatch | null> {
  const { data, error } = await admin.rpc("fn_match_verified_account", {
    p_email: email,
    p_phone: phone,
  });
  if (error) {
    console.error("[post-login-link] fn_match_verified_account failed", error.code, error.message);
    return null;
  }
  const parsed = verifiedMatchSchema.safeParse(data);
  if (!parsed.success) {
    console.error(
      "[post-login-link] unexpected fn_match_verified_account shape",
      parsed.error.message,
    );
    return null;
  }
  return parsed.data;
}

async function confirmAdmission(
  userClient: SupabaseClient,
  callerId: string,
  studentId: string,
  userAgent: string | null,
  cors: Cors,
): Promise<Response> {
  const { data: student, error: sErr } = await userClient
    .from("students")
    .select(
      "id, tenant_id, property_id, phone, email, profile_id, full_name, admission_number, deleted_at",
    )
    .eq("id", studentId)
    .maybeSingle();
  if (sErr) {
    console.error("[post-login-link] student read failed", sErr.code, sErr.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  if (!student || student.deleted_at) {
    return fail(404, "STUDENT_NOT_FOUND", "Student not found", cors);
  }
  const tenantId = String(student.tenant_id);
  const propertyId = String(student.property_id);

  // Authorization before any state is revealed (web checked profile_id first).
  const { data: isAdmin, error: roleErr } = await userClient.rpc("has_tenant_role", {
    _user_id: callerId,
    _tenant_id: tenantId,
    _role: "HOSTEL_ADMIN",
  });
  if (roleErr) {
    console.error("[post-login-link] has_tenant_role failed", roleErr.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  if (isAdmin !== true) {
    // Write scope with a null block, matching the "students warden update" policy (admission
    // confirmation happens before any allocation).
    const { data: wardenOk, error: wardenErr } = await userClient.rpc("warden_can_write_scope", {
      _user_id: callerId,
      _tenant_id: tenantId,
      _property_id: propertyId,
      _block_id: null,
    });
    if (wardenErr) {
      console.error("[post-login-link] warden_can_write_scope failed", wardenErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
    if (wardenOk !== true) {
      return fail(
        403,
        "ADMISSION_FORBIDDEN",
        "Only a Hostel Admin or Warden can confirm admissions",
        cors,
      );
    }
  }

  if (student.profile_id) {
    return fail(
      409,
      "STUDENT_ALREADY_LINKED",
      "This student is already linked to an account",
      cors,
      {
        profile_id: String(student.profile_id),
      },
    );
  }

  const admin = adminClient();
  const match = await matchVerifiedAccount(
    admin,
    student.email ? String(student.email) : null,
    student.phone ? String(student.phone) : null,
  );
  if (!match) return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  if (match.status === "none") {
    return fail(409, "ACCOUNT_NOT_FOUND", ACCOUNT_NOT_FOUND_MESSAGE, cors);
  }
  if (match.status === "ambiguous") {
    return fail(409, "ACCOUNT_AMBIGUOUS", ACCOUNT_AMBIGUOUS_MESSAGE, cors);
  }
  const matchedId = match.profile_id;

  // Service role: another tenant's student row is invisible to the caller, but uniq_students_profile
  // is global.
  const { data: already, error: alreadyErr } = await admin
    .from("students")
    .select("id")
    .eq("profile_id", matchedId)
    .is("deleted_at", null)
    .limit(1);
  if (alreadyErr) {
    console.error("[post-login-link] linked-elsewhere check failed", alreadyErr.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  if (already && already.length) {
    return fail(
      409,
      "ACCOUNT_LINKED_ELSEWHERE",
      "That account is already linked to another student record",
      cors,
    );
  }

  // A SUSPENDED / REVOKED membership in this tenant is a staff decision: confirming an admission
  // must not quietly undo it (fn_post_login_link refuses the same case with 'membership_blocked',
  // and S4 only ever activates INVITED memberships). Checked before the student row is linked.
  const { data: membership, error: memErr } = await admin
    .from("tenant_memberships")
    .select("status, revoked_at, joined_at")
    .eq("tenant_id", tenantId)
    .eq("user_id", matchedId)
    .maybeSingle();
  if (memErr) {
    console.error("[post-login-link] membership read failed", memErr.code, memErr.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  if (isMembershipBlocked(membership)) {
    return fail(409, "MEMBERSHIP_BLOCKED", MEMBERSHIP_BLOCKED_MESSAGE, cors);
  }

  const { data: linkedRows, error: linkErr } = await userClient
    .from("students")
    .update({ profile_id: matchedId, portal_access_enabled: true })
    .eq("id", studentId)
    .is("profile_id", null)
    .select("id");
  if (linkErr) {
    if (linkErr.code === "23505") {
      return fail(
        409,
        "ACCOUNT_LINKED_ELSEWHERE",
        "That account is already linked to another student record",
        cors,
      );
    }
    console.error("[post-login-link] student link failed", linkErr.code, linkErr.message);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
  if (!linkedRows || linkedRows.length === 0) {
    // Linked concurrently by someone else (or RLS hid the row for update).
    const { data: now } = await admin
      .from("students")
      .select("profile_id")
      .eq("id", studentId)
      .maybeSingle();
    if (now?.profile_id) {
      return fail(
        409,
        "STUDENT_ALREADY_LINKED",
        "This student is already linked to an account",
        cors,
        {
          profile_id: String(now.profile_id),
        },
      );
    }
    return fail(
      403,
      "ADMISSION_FORBIDDEN",
      "Only a Hostel Admin or Warden can confirm admissions",
      cors,
    );
  }

  // tenant_memberships / role_assignments writes are HOSTEL_ADMIN-only under RLS, so a warden's own
  // client would be denied: service role, now that the caller is authorized (web parity).
  // Insert ACTIVE, or promote an INVITED row; an ACTIVE row is left alone and a row that turned
  // SUSPENDED / REVOKED since the check above is never overwritten (fn_post_login_link parity).
  const nowIso = new Date().toISOString();
  let promoteInvited = membership?.status === "INVITED";
  if (!membership) {
    const { error: insErr } = await admin
      .from("tenant_memberships")
      .insert({ tenant_id: tenantId, user_id: matchedId, status: "ACTIVE", joined_at: nowIso });
    if (insErr && insErr.code !== "23505") {
      console.error("[post-login-link] membership insert failed", insErr.code, insErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
    // 23505: a row appeared concurrently; promote it only if it is a pending invite.
    promoteInvited = insErr !== null;
  }
  if (promoteInvited) {
    const { error: upErr } = await admin
      .from("tenant_memberships")
      .update({ status: "ACTIVE", joined_at: membership?.joined_at ?? nowIso })
      .eq("tenant_id", tenantId)
      .eq("user_id", matchedId)
      .eq("status", "INVITED")
      .is("revoked_at", null);
    if (upErr) {
      console.error("[post-login-link] membership promote failed", upErr.code, upErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
  }

  const { data: existingRole } = await admin
    .from("role_assignments")
    .select("id")
    .eq("user_id", matchedId)
    .eq("tenant_id", tenantId)
    .eq("role", "STUDENT")
    .is("revoked_at", null)
    .limit(1);
  if (!existingRole?.length) {
    const { error: rErr } = await admin.from("role_assignments").insert({
      tenant_id: tenantId,
      user_id: matchedId,
      role: "STUDENT",
      property_id: propertyId,
      is_active: true,
      granted_by: callerId,
      granted_at: nowIso,
    });
    if (rErr) {
      console.error("[post-login-link] role insert failed", rErr.message);
      return fail(500, "INTERNAL", GENERIC_ERROR, cors);
    }
  }

  // A self-signed-up student captured their guardian's name/phone as auth metadata (SignupForm).
  // Create the guardian only when the student has no live guardian link yet (web parity).
  let guardianCreated = false;
  try {
    const { data: existingLink } = await userClient
      .from("student_guardians")
      .select("id")
      .eq("student_id", studentId)
      .is("unlinked_at", null)
      .limit(1);
    if (!existingLink?.length) {
      const { data: authUser } = await admin.auth.admin.getUserById(matchedId);
      const meta = (authUser?.user?.user_metadata ?? {}) as Record<string, unknown>;
      const guardianName = typeof meta.guardian_name === "string" ? meta.guardian_name.trim() : "";
      const guardianPhoneRaw =
        typeof meta.guardian_phone === "string" ? meta.guardian_phone.trim() : "";
      if (guardianName && guardianPhoneRaw) {
        const guardianPhone = normalizeIndianPhone(guardianPhoneRaw);
        const { data: existingG } = await userClient
          .from("guardians")
          .select("id")
          .eq("tenant_id", tenantId)
          .eq("phone", guardianPhone)
          .is("deleted_at", null)
          .limit(1);
        let guardianId = existingG?.[0]?.id ? String(existingG[0].id) : null;
        if (!guardianId) {
          const { data: gIns, error: gErr } = await userClient
            .from("guardians")
            .insert({ tenant_id: tenantId, full_name: guardianName, phone: guardianPhone })
            .select("id")
            .single();
          if (gErr || !gIns) throw new Error(gErr?.message ?? "guardian insert returned no row");
          guardianId = String(gIns.id);
        }
        const { error: sgErr } = await userClient.from("student_guardians").insert({
          tenant_id: tenantId,
          student_id: studentId,
          guardian_id: guardianId,
          relationship: "GUARDIAN",
          is_primary: true,
          is_emergency_contact: true,
        });
        if (sgErr) throw new Error(sgErr.message);
        guardianCreated = true;
      }
    }
  } catch (e) {
    // The account link itself succeeded; a guardian can still be added from the student detail.
    console.warn(
      "[post-login-link] guardian from metadata failed",
      e instanceof Error ? e.message : e,
    );
  }

  const { error: auditErr } = await admin.from("audit_logs").insert({
    tenant_id: tenantId,
    property_id: propertyId,
    actor_user_id: callerId,
    action: "STUDENT_ACCOUNT_LINKED",
    entity_type: "students",
    entity_id: studentId,
    after_data: { profile_id: matchedId, guardian_created: guardianCreated, channel: "edge" },
    user_agent: userAgent,
  });
  if (auditErr) console.warn("[post-login-link] audit insert failed", auditErr.message);

  const phone = student.phone ? String(student.phone).trim() : "";
  if (phone) {
    const { data: property } = await userClient
      .from("properties")
      .select("name")
      .eq("id", propertyId)
      .maybeSingle();
    const admissionVariables = {
      name: student.full_name ?? "Student",
      admission_id: student.admission_number ?? studentId.slice(0, 8),
      hostel: property?.name ?? "hostel",
    };
    await dispatchNotification(
      userClient,
      {
        channel: "SMS",
        templateKey: "admission_approved",
        recipient: { phone },
        variables: admissionVariables,
        eventType: "ADMISSION_APPROVED",
        tenantId,
        propertyId,
        referenceId: studentId,
      },
      "post-login-link",
    );
    await dispatchNotification(
      userClient,
      {
        channel: "WHATSAPP",
        templateKey: "admission_approved",
        recipient: { phone },
        variables: admissionVariables,
        eventType: "ADMISSION_APPROVED",
        tenantId,
        propertyId,
        referenceId: `${studentId}-whatsapp`,
      },
      "post-login-link",
    );
  }

  return ok(
    { student_id: studentId, profile_id: matchedId, guardian_created: guardianCreated },
    cors,
  );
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

    const limit = await checkRateLimit(
      adminClient(),
      `post-login-link:${userId}`,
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

    if (parsed.data.action === "self") return await linkSelf(userId, cors);
    return await confirmAdmission(
      caller.client,
      userId,
      parsed.data.student_id,
      req.headers.get("user-agent"),
      cors,
    );
  } catch (e) {
    console.error("[post-login-link] unhandled", e instanceof Error ? e.message : e);
    return fail(500, "INTERNAL", GENERIC_ERROR, cors);
  }
});
