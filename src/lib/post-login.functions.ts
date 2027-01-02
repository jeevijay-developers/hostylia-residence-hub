import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeIndianPhone, phoneNumbersMatch } from "@/schemas/auth";
import { activateOwnInvites } from "@/lib/activate-invites";
import { readBackendCapabilityState } from "@/lib/backend-capability-state";
import { phoneSuffixPattern, runPostLoginLink } from "@/lib/post-login-link";

export type PostLoginDestination =
  | "/super-admin/dashboard"
  | "/admin/dashboard"
  | "/accountant/dashboard"
  | "/warden/daily-brief"
  | "/student/home"
  | "/parent/overview";

type ResolveResult =
  | { kind: "destination"; destination: PostLoginDestination }
  | { kind: "pending"; as?: "student" | "parent" }
  | { kind: "login" };

function destinationForRole(role: string | null | undefined): PostLoginDestination | null {
  switch (role) {
    case "SUPER_ADMIN":
      return "/super-admin/dashboard";
    case "HOSTEL_ADMIN":
      return "/admin/dashboard";
    case "ACCOUNTANT":
      return "/accountant/dashboard";
    case "WARDEN":
      return "/warden/daily-brief";
    case "STUDENT":
      return "/student/home";
    case "PARENT":
      return "/parent/overview";
    default:
      return null;
  }
}

async function linkGuardianProfiles(
  supabaseAdmin: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  authPhone: string,
) {
  const pattern = phoneSuffixPattern(authPhone);
  if (!pattern) return 0;
  const { data: candidates, error: listErr } = await supabaseAdmin
    .from("guardians")
    .select("id, phone")
    .is("profile_id", null)
    .is("deleted_at", null)
    .like("phone", pattern);
  if (listErr) throw new Error(listErr.message);

  const matches = (candidates ?? []).filter((row) => phoneNumbersMatch(authPhone, row.phone ?? ""));
  for (const row of matches) {
    const { error } = await supabaseAdmin
      .from("guardians")
      .update({ profile_id: userId, portal_access_enabled: true })
      .eq("id", row.id);
    if (error) throw new Error(error.message);
  }
  return matches.length;
}

async function hasGuardianLink(
  supabaseAdmin: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
) {
  const { data, error } = await supabaseAdmin
    .from("guardians")
    .select("id")
    .eq("profile_id", userId)
    .is("deleted_at", null)
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** Linked as a guardian, and no student row is linked to this user. */
async function isGuardianOnly(
  supabaseAdmin: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
) {
  if (!(await hasGuardianLink(supabaseAdmin, userId))) return false;
  const { data, error } = await supabaseAdmin
    .from("students")
    .select("id")
    .eq("profile_id", userId)
    .is("deleted_at", null)
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length === 0;
}

async function linkStudentProfiles(
  supabaseAdmin: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  authPhone: string,
) {
  const pattern = phoneSuffixPattern(authPhone);
  if (!pattern) return 0;
  const { data: candidates, error: listErr } = await supabaseAdmin
    .from("students")
    .select("id, tenant_id, property_id, phone, profile_id")
    .is("profile_id", null)
    .is("deleted_at", null)
    .like("phone", pattern)
    // Public-form applicants are linked only by fn_link_public_applicant (unique
    // match required); don't let the loose phone sweep claim them.
    .or("status.neq.APPLICANT,metadata->>origin.is.null,metadata->>origin.neq.apply_form");
  if (listErr) throw new Error(listErr.message);

  const matches = (candidates ?? []).filter((row) => phoneNumbersMatch(authPhone, row.phone ?? ""));
  let linked = 0;
  const nowIso = new Date().toISOString();

  for (const student of matches) {
    const { error: linkErr } = await supabaseAdmin
      .from("students")
      .update({ profile_id: userId, portal_access_enabled: true })
      .eq("id", student.id);
    if (linkErr) throw new Error(linkErr.message);

    const { error: mErr } = await supabaseAdmin.from("tenant_memberships").upsert(
      {
        tenant_id: student.tenant_id,
        user_id: userId,
        status: "ACTIVE",
        joined_at: nowIso,
      },
      { onConflict: "tenant_id,user_id" },
    );
    if (mErr) throw new Error(mErr.message);

    const { data: existingRole } = await supabaseAdmin
      .from("role_assignments")
      .select("id")
      .eq("user_id", userId)
      .eq("tenant_id", student.tenant_id)
      .eq("role", "STUDENT")
      .is("revoked_at", null)
      .limit(1);
    if (!existingRole?.length) {
      const { error: rErr } = await supabaseAdmin.from("role_assignments").insert({
        tenant_id: student.tenant_id,
        user_id: userId,
        role: "STUDENT",
        property_id: student.property_id,
        is_active: true,
        granted_at: nowIso,
      });
      if (rErr) throw new Error(rErr.message);
    }
    linked += 1;
  }
  return linked;
}

/**
 * Idempotent post-login pipeline: link guardian/student rows by phone, activate
 * staff invites, then resolve the dashboard route. Uses service role for phone
 * matching because guardians are not readable by phone until profile_id is set.
 *
 * Mobile counterpart of the linking half: the `post-login-link` Edge Function
 * (supabase/functions/post-login-link, action "self") → SQL fn_post_login_link.
 * It is deliberately stricter (verified phone only; a student is linked only on
 * a single unambiguous match; never into a SUSPENDED/REVOKED membership). Keep
 * the two in step when changing the linking rules here.
 */
export const resolvePostLoginDestination = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ResolveResult> => {
    const { userId, supabase } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: userRes, error: uErr } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (uErr || !userRes.user) return { kind: "login" };
    const user = userRes.user;
    const authPhone = user.phone ? normalizeIndianPhone(user.phone) : null;

    // B5 live: one SQL function links applicants, guardians and students for both apps (and, with
    // B24, opens a staff review instead of re-linking a guardian that belongs to another login).
    // Three states: when the capability read itself fails ("error") the SQL link is still tried (a
    // missing function only logs and returns null), but the looser JS phone linkers below never run.
    const b5 = await readBackendCapabilityState(supabase, "B5");
    const linkedInSql = b5 !== "absent" && (await runPostLoginLink(supabaseAdmin, userId)) !== null;

    // Legacy path (before B5, or if the SQL call failed). Public-form applicants: link by VERIFIED
    // email/phone when exactly one unambiguous record matches (all checks run inside the DB
    // function). Must never break sign-in, so failures are logged and swallowed.
    if (!linkedInSql) {
      try {
        // Not in the generated DB types until they are regenerated after the migration.
        const untyped = supabaseAdmin as unknown as {
          rpc: (
            fn: string,
            args: Record<string, unknown>,
          ) => PromiseLike<{ error: { message: string } | null }>;
        };
        const { error: autoLinkErr } = await untyped.rpc("fn_link_public_applicant", {
          p_user_id: userId,
        });
        if (autoLinkErr) console.warn("fn_link_public_applicant failed", autoLinkErr.message);
      } catch (e) {
        console.warn("fn_link_public_applicant threw", e);
      }
    }

    // The JS phone linkers only run when B5 is confirmed NOT deployed. Once it is (or when the capability
    // read failed and that is unknown), a failed fn_post_login_link call (logged by runPostLoginLink) is
    // not retried with the looser JS rules: they match the unverified auth phone and skip the D-TAKEOVER
    // review. The next sign-in (or /post-login) links again.
    if (authPhone && b5 === "absent") {
      await linkGuardianProfiles(supabaseAdmin, userId, authPhone);
      // A number that belongs to a guardian is that guardian's login, not the
      // login of a student row that merely lists the same number (data-entry
      // overlap) — so don't also claim student rows by phone for a guardian.
      if (!(await hasGuardianLink(supabaseAdmin, userId))) {
        await linkStudentProfiles(supabaseAdmin, userId, authPhone);
      }
    }

    await activateOwnInvites(supabase, userId);

    const { data: isSuperAdmin } = await supabase.rpc("is_super_admin", { _user_id: userId });
    if (isSuperAdmin) return { kind: "destination", destination: "/super-admin/dashboard" };

    // Every active membership, oldest first (same order as mobile): one without a role must not hide the
    // role held in another hostel.
    const { data: memberships, error: membershipErr } = await supabase
      .from("tenant_memberships")
      .select("tenant_id")
      .eq("user_id", userId)
      .eq("status", "ACTIVE")
      .order("created_at")
      .order("tenant_id");
    if (membershipErr) throw new Error(membershipErr.message);

    for (const { tenant_id: tenantId } of memberships ?? []) {
      const { data: role, error: roleErr } = await supabase.rpc("get_user_role", {
        p_user_id: userId,
        p_tenant_id: tenantId,
      });
      if (roleErr) throw new Error(roleErr.message);
      // A STUDENT role not backed by a student row linked to this user (e.g.
      // stamped by an earlier phone match) must not outrank a real guardian
      // link — otherwise a parent lands in the student flow.
      if (role === "STUDENT" && (await isGuardianOnly(supabaseAdmin, userId))) {
        return { kind: "destination", destination: "/parent/overview" };
      }
      const dest = destinationForRole(role);
      if (dest) return { kind: "destination", destination: dest };
    }

    const hostelName =
      (user.user_metadata?.hostel_name as string | undefined) ??
      (user.user_metadata?.hostelName as string | undefined);
    if (hostelName?.trim()) {
      const { error: provisionErr } = await supabase
        .rpc("fn_provision_tenant", { p_hostel_name: hostelName })
        .single();
      if (!provisionErr) return { kind: "destination", destination: "/admin/dashboard" };
    }

    const { data: studentRows } = await supabase
      .from("students")
      .select("id")
      .eq("profile_id", userId)
      .is("deleted_at", null)
      .limit(1);
    if (studentRows?.length) return { kind: "destination", destination: "/student/home" };

    const { data: guardianRows } = await supabase
      .from("guardians")
      .select("id")
      .eq("profile_id", userId)
      .is("deleted_at", null)
      .limit(1);
    if (guardianRows?.length) return { kind: "destination", destination: "/parent/overview" };

    // Nothing resolved to a dashboard. Decide which "pending" explanation is
    // true from the records that actually carry this number — never from a
    // default. (A student whose row is linked to a different profile, e.g. a
    // legacy duplicate account, used to be told "not linked to a student
    // profile / guardian" because this fell back to "parent".) No link is
    // created or reassigned here.
    return { kind: "pending", as: await inferPendingRole(supabaseAdmin, userId, authPhone, user) };
  });

type AdminRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>;
};

const pendingRoleHintSchema = z.enum(["student", "parent"]).nullable();

/**
 * Which "pending" explanation fits this login's phone: a student row carries it, else a guardian row.
 * Answered in SQL by fn_pending_role_hint (migration 20261208093100; indexed normalize_phone lookups,
 * service_role only). Until that is deployed (PGRST202 / 42883) the same rule runs here, with the rows
 * pre-filtered in the database by the phone's last digits instead of reading every student and guardian
 * phone of every tenant (which PostgREST also cut off at 1000 rows).
 */
async function inferPendingRole(
  supabaseAdmin: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  authPhone: string | null,
  user: import("@supabase/supabase-js").User,
): Promise<"student" | "parent" | undefined> {
  if (authPhone) {
    const { data, error } = await (supabaseAdmin as unknown as AdminRpc).rpc(
      "fn_pending_role_hint",
      { p_user_id: userId },
    );
    const hint = error ? null : pendingRoleHintSchema.safeParse(data);
    if (hint?.success) {
      if (hint.data) return hint.data;
    } else {
      if (error && error.code !== "PGRST202" && error.code !== "42883") {
        console.warn("[post-login] fn_pending_role_hint failed", error.code, error.message);
      }
      const pattern = phoneSuffixPattern(authPhone);
      if (pattern) {
        const [{ data: students }, { data: guardians }] = await Promise.all([
          supabaseAdmin
            .from("students")
            .select("phone")
            .is("deleted_at", null)
            .like("phone", pattern)
            .limit(1000),
          supabaseAdmin
            .from("guardians")
            .select("phone")
            .is("deleted_at", null)
            .like("phone", pattern)
            .limit(1000),
        ]);
        if ((students ?? []).some((r) => phoneNumbersMatch(authPhone, r.phone ?? "")))
          return "student";
        if ((guardians ?? []).some((r) => phoneNumbersMatch(authPhone, r.phone ?? "")))
          return "parent";
      }
    }
  }
  return user.user_metadata?.signup_role === "STUDENT" ? "student" : undefined;
}
