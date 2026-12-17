import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { organizationSettingsSchema, propertySettingsSchema } from "@/schemas/settings";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { emailSchema, normalizeIndianPhone } from "@/schemas/auth";
import {
  StaffPermissionDependencyError,
  StaffPermissionScopeError,
  isStaffRole,
  normalizeStaffPermissions,
  sameStaffPermissions,
  staffPermissionsSchema,
  staffRoleSchema,
} from "@/schemas/staff-permissions";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { dispatchNotification } from "@/lib/dispatch-notification";
import { activateOwnInvites } from "@/lib/activate-invites";

// Staff permissions come from the one catalog (src/schemas/staff-permissions.ts, mirrored by
// private.staff_permission_catalog() in 20261209090100_staff_permission_catalog.sql): a Warden holds
// only operational keys, an Accountant only finance keys. The wire schema accepts catalog keys only;
// the role check runs here (invite: in the schema, update: once the row's role is read) AND in the
// database trigger, so a crafted request can never give an Accountant student edits or a Warden
// finance access beyond the optional Finance section (view / add / edit of fee templates and
// invoices, payments view / record, refund requests; all off by default; a write key needs its View
// key — StaffPermissionDependencyError here, hint STAFF_PERMISSION_REQUIRES_KEY in the database).
const inviteSchema = z
  .object({
    tenant_id: z.string().uuid(),
    property_id: z.string().uuid().nullable().optional(),
    block_id: z.string().uuid().nullable().optional(),
    full_name: z.string().trim().min(2).max(120).nullable().optional(),
    // Required — see inviteStaff: email is the one contact every invite must
    // have, phone stays optional.
    email: emailSchema,
    phone: z.string().trim().min(6).nullable().optional(),
    role: staffRoleSchema,
    // Omitted/empty = use the role's default access, unchanged.
    permissions: staffPermissionsSchema.optional(),
  })
  .superRefine((d, ctx) => {
    if (!d.permissions) return;
    try {
      normalizeStaffPermissions(d.role, d.permissions);
    } catch (e) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["permissions"],
        message: e instanceof Error ? e.message : "Invalid permissions for this role",
      });
    }
  });

/** Same text as StaffPermissionDependencyError for the Warden pair, for the database's own refusal. */
const WARDEN_CASH_COLLECTION_DEPENDENCY_MESSAGE =
  '"Collect" needs "View dues" for a Warden. Turn on "View dues" too, or turn "Collect" off.';

/**
 * A role_assignments write refused by the PRM1 trigger (22023) becomes a readable message; any other
 * error is returned unchanged. The app validates first, so this only fires when the database and the
 * app catalog disagree (e.g. a stale client).
 */
function staffPermissionWriteError<E extends { code?: string; hint?: string; message: string }>(
  err: E,
): E | Error {
  if (err.code === "22023" && err.hint === "STAFF_PERMISSION_REQUIRES_KEY") {
    return new Error(WARDEN_CASH_COLLECTION_DEPENDENCY_MESSAGE);
  }
  if (err.code === "22023" && err.hint === "STAFF_PERMISSION_NOT_IN_ROLE_CATALOG") {
    return new Error(err.message);
  }
  return err;
}

type StaffAuditRow = {
  tenant_id: string;
  property_id: string | null;
  actor_user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before_data?: Json;
  after_data?: Json;
};

/** audit_logs has no client INSERT policy. Service role only. */
async function writeStaffAudit(row: StaffAuditRow) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("audit_logs").insert(row);
    if (error) console.warn("[admin-staff] audit_logs insert failed", error.message);
  } catch (e) {
    console.warn("[admin-staff] audit_logs insert failed", e);
  }
}

/** The request's user-JWT client from requireSupabaseAuth (or the server admin client). */
type StaffClient = SupabaseClient<Database>;

export async function assertAdmin(supabase: StaffClient, userId: string, tenantId: string) {
  const { data, error } = await supabase.rpc("has_tenant_role", {
    _user_id: userId,
    _tenant_id: tenantId,
    _role: "HOSTEL_ADMIN",
  });
  if (error) throw error;
  if (!data) throw new Error("Only HOSTEL_ADMIN can manage staff");
}

/**
 * Best-effort invite/resend notification (IN_APP + email/SMS depending on
 * which contact channel the person was invited through). Shared by
 * `inviteStaff` and `resendStaffInvite` so there's one notification path,
 * not two. Exported so `student.functions.ts` can reuse this exact
 * invite + set-password mechanism for direct student onboarding (Admin →
 * Add Student), instead of re-implementing an email/link flow.
 *
 * Enriches the notification with: invitee display name, hostel/org name,
 * invitation date, and a password-setup link generated via the admin API.
 */
export async function sendStaffInviteNotification(
  supabase: StaffClient,
  args: {
    inviteeId: string;
    email: string | null;
    phone: string | null;
    role: string;
    tenantId: string;
    propertyId?: string | null;
    referenceId: string;
  },
) {
  try {
    await sendStaffInviteNotificationInner(supabase, args);
  } catch (e) {
    // Fire-and-forget from the caller's side (see inviteStaff/resendStaffInvite)
    // — staff creation must never fail because the invite email was slow or
    // the provider errored, so nothing here is allowed to throw or reject.
    console.warn("sendStaffInviteNotification failed (staff record was still created)", e);
  }
}

async function sendStaffInviteNotificationInner(
  supabase: StaffClient,
  args: {
    inviteeId: string;
    email: string | null;
    phone: string | null;
    role: string;
    tenantId: string;
    propertyId?: string | null;
    referenceId: string;
  },
) {
  // Service-role client for cross-user lookups and admin auth API
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // 1. Resolve invitee display name from profiles
  const { data: profileRow } = await supabaseAdmin
    .from("profiles")
    .select("full_name")
    .eq("id", args.inviteeId)
    .maybeSingle();
  const inviteeName =
    profileRow?.full_name?.trim() || (args.email ? args.email.split("@")[0] : null) || "there";

  // 2. Resolve hostel/property name for the email body
  let hostelName = "Hostylia";
  if (args.propertyId) {
    const { data: propRow } = await supabaseAdmin
      .from("properties")
      .select("name")
      .eq("id", args.propertyId)
      .maybeSingle();
    if (propRow?.name) hostelName = propRow.name;
  } else {
    // Fall back to the tenant's organization legal name
    const { data: orgRows } = await supabaseAdmin
      .from("organizations")
      .select("legal_name")
      .eq("tenant_id", args.tenantId)
      .limit(1);
    const orgName = orgRows?.[0]?.legal_name;
    if (orgName) hostelName = orgName;
  }

  // 3. Generate a password-setup link (email invites only).
  //    We use type:"recovery" so the user lands on /reset-password and can
  //    set their first password. Set APP_URL to the production URL in the
  //    server environment (see resolveAppUrl for the fallback).
  const { resolveAppUrl } = await import("@/lib/app-url.server");
  const appUrl = resolveAppUrl();
  let setupUrl = `${appUrl}/reset-password`;
  if (args.email) {
    try {
      const { data: linkData } = await supabaseAdmin.auth.admin.generateLink({
        type: "recovery",
        email: args.email,
        options: { redirectTo: `${appUrl}/reset-password` },
      });
      // Supabase returns the action_link under properties
      const actionLink = (linkData as Record<string, unknown> | null)?.properties as
        Record<string, unknown> | undefined;
      if (actionLink?.action_link) setupUrl = String(actionLink.action_link);
    } catch {
      // best-effort — plain /reset-password link is still usable
    }
  }

  // Human-readable role label
  const roleDisplay =
    args.role === "WARDEN"
      ? "Warden"
      : args.role === "ACCOUNTANT"
        ? "Accountant"
        : args.role === "HOSTEL_ADMIN"
          ? "Hostel Admin"
          : args.role === "STUDENT"
            ? "Student"
            : args.role;

  const inviteDate = new Date().toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  const variables: Record<string, string> = {
    role: roleDisplay,
    invitee_name: inviteeName,
    hostel_name: hostelName,
    invite_date: inviteDate,
    setup_url: setupUrl,
    expiry_days: "7",
    year: new Date().getFullYear().toString(),
  };

  const channels: Array<"IN_APP" | "EMAIL" | "SMS"> = ["IN_APP", args.email ? "EMAIL" : "SMS"];
  let emailFailure: string | null = null;
  for (const ch of channels) {
    const recipient: Record<string, string | undefined> = {};
    if (ch === "IN_APP") recipient.userId = args.inviteeId;
    if (ch === "EMAIL") recipient.email = args.email ?? undefined;
    if (ch === "SMS") recipient.phone = args.phone ?? undefined;
    if (!recipient.userId && !recipient.email && !recipient.phone) continue;
    // dispatchNotification never throws — it reports provider rejections
    // (e.g. Resend rejecting the API key) via `ok:false` in its return value
    // instead. Reading `.ok` here is required, not optional — without it a
    // failed send looks identical to a successful one.
    const result = await dispatchNotification(supabase, {
      channel: ch,
      templateKey: "staff_invite",
      recipient,
      variables,
      eventType: "STAFF_INVITE",
      tenantId: args.tenantId,
      propertyId: args.propertyId ?? undefined,
      referenceId: args.referenceId,
    });
    // IN_APP/SMS stay best-effort (unchanged); EMAIL failures are surfaced
    // so callers can decide whether to report or swallow them.
    if (ch === "EMAIL" && !result.ok) {
      emailFailure = result.message || "Email provider rejected the request";
    }
  }
  if (emailFailure) throw new Error(emailFailure);
}

/**
 * Like `sendStaffInviteNotification`, but reports the outcome instead of
 * swallowing it — the invite email is the point of inviting staff, so the
 * admin must be told when it did not go out. The staff record is already
 * saved by the time this runs; a failure here never rolls it back.
 */
async function sendStaffInviteReporting(
  supabase: StaffClient,
  args: Parameters<typeof sendStaffInviteNotification>[1],
) {
  try {
    await sendStaffInviteNotificationInner(supabase, args);
    return { email_sent: true as const, email_error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not send the invitation email";
    console.error("staff invite: notification failed", e);
    return { email_sent: false as const, email_error: message };
  }
}

/**
 * Invite Warden/Accountant. Creates the tenant_membership as INVITED and
 * the role_assignment as `is_active: false` — a PENDING invitation, not
 * live access. `role_assignments.is_active` is exactly what every RLS
 * helper (`is_finance_staff`, `has_tenant_role`, `get_user_role`, etc.)
 * gates on, so a pending invite genuinely cannot reach any staff route or
 * RLS-protected data — no separate "pending block" needed anywhere else.
 * Activation happens the moment the invitee actually signs in for the
 * first time and proves ownership of the contact info (password sign-in
 * or OTP verification), via the pre-existing `activateMyInvites()` —
 * already wired into both `LoginForm.tsx` and `verify-otp.tsx`. This
 * restores that intended flow; a later change had short-circuited it by
 * marking new assignments active immediately, which is the bug this
 * fixes (an invite to a bounced/non-existent email looked identical to a
 * real active staff member).
 */
export const inviteStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => inviteSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    // Login matches auth.users.phone by exact string — a bare 10-digit
    // number stored here would silently never match "+91…" typed at sign-in.
    const phone = data.phone ? normalizeIndianPhone(data.phone) : null;
    const email = data.email.trim().toLowerCase();

    // Resolve by email/phone (may not exist yet). `profiles` RLS only allows
    // reading your own row, so looking up someone else's by contact info
    // needs the service-role client, not the request-scoped `supabase`.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: byEmail } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .ilike("email", email)
      .limit(1);
    const emailProfileId: string | null = byEmail?.[0]?.id ?? null;

    let phoneProfileId: string | null = null;
    if (phone) {
      // Profiles hold this number as "+91…", "91…" or bare 10 digits — match
      // on the normalized number (same lookup phone-uniqueness elsewhere
      // uses) so an already-registered number is never missed.
      const { data: existingId } = await supabaseAdmin.rpc(
        "find_profile_id_by_phone" as never,
        { p_phone: phone } as never,
      );
      if (typeof existingId === "string") phoneProfileId = existingId;
    }

    // Email and phone must belong to the same (possibly nonexistent) person.
    // Either one matching a *different* existing account is a real conflict
    // — reject outright rather than silently attaching a new role to
    // whichever account happened to match (that used to be possible, and is
    // exactly how one account ends up holding two unrelated roles).
    if (phoneProfileId && (!emailProfileId || phoneProfileId !== emailProfileId)) {
      throw new Error("This mobile number is already registered.");
    }

    let inviteeId: string | null = emailProfileId;

    // Duplicate handling: an already-ACTIVE assignment for this exact
    // person+role+tenant is a real conflict; an already-PENDING one just
    // means "resend", not "create a second invite". Any other existing
    // profile match (no assignment at all for this role+tenant — e.g. an
    // Admin's own email, or someone with a different role entirely) is
    // rejected outright, with no write to that person's profile at all —
    // checked *before* touching full_name, so a rejected attempt can never
    // have the side effect of renaming someone else's account.
    if (inviteeId) {
      const { data: existingRa } = await supabase
        .from("role_assignments")
        .select("id,is_active,revoked_at")
        .eq("tenant_id", data.tenant_id)
        .eq("user_id", inviteeId)
        .eq("role", data.role)
        .is("revoked_at", null)
        .order("granted_at", { ascending: false })
        .limit(1);
      const existing = existingRa?.[0];
      if (existing?.is_active) {
        throw new Error("This person already has active access for this role.");
      }
      if (existing && !existing.is_active) {
        // Reusing an existing (e.g. orphaned/partial-invite/test) profile
        // skips the createUser call below, which is the only place
        // full_name otherwise gets set — so the name the admin just typed
        // here would silently be dropped in favor of whatever (often
        // garbage, from earlier testing) name the shell profile already
        // had. The admin typing a name in this form is a deliberate act —
        // it should always win. Only reached for a genuine resend (we
        // already know this is the same pending invite), never for a
        // rejected duplicate.
        if (data.full_name) {
          await supabaseAdmin
            .from("profiles")
            .update({ full_name: data.full_name })
            .eq("id", inviteeId);
        }
        // Awaited, but never blocks meaningfully — sendStaffInviteNotification
        // (and the send-notification edge function it calls) only waits for
        // the notification job to be queued, never for actual email/SMS
        // delivery, and never throws. Awaiting (rather than a bare `void`
        // fire-and-forget) matters specifically because this app runs on
        // Cloudflare Workers: an un-awaited promise can be killed the moment
        // the response is sent, silently dropping the invite notification.
        const sent = await sendStaffInviteReporting(supabase, {
          inviteeId,
          email,
          phone,
          role: data.role,
          tenantId: data.tenant_id,
          propertyId: data.property_id,
          referenceId: existing.id,
        });
        return {
          role_assignment_id: existing.id,
          invitee_id: inviteeId,
          resent: true as const,
          ...sent,
        };
      }
      throw new Error("This email is already registered.");
    }

    // Brand new person. createUser enforces email uniqueness natively
    // (auth.users), and the normalized-phone-uniqueness guard on `profiles`
    // (fired by the on_auth_user_created -> handle_new_user trigger) catches
    // a genuinely concurrent duplicate that raced past the checks above —
    // translated to the same friendly messages used for the pre-checks.
    const { data: created, error: cErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      phone: phone ?? undefined,
      email_confirm: false,
      phone_confirm: false,
      user_metadata: {
        full_name: data.full_name ?? undefined,
        invited_role: data.role,
        invited_tenant: data.tenant_id,
      },
    });
    if (cErr) {
      const msg = cErr.message.toLowerCase();
      if (msg.includes("phone")) throw new Error("This mobile number is already registered.");
      if (msg.includes("email") || msg.includes("already registered")) {
        throw new Error("This email is already registered.");
      }
      throw cErr;
    }
    inviteeId = created.user?.id ?? null;
    if (!inviteeId) throw new Error("could not create invitee");

    // tenant_memberships — INVITED, not ACTIVE. `activateMyInvites` flips
    // this (and joined_at) to ACTIVE on the invitee's first real sign-in.
    const nowIso = new Date().toISOString();
    const { error: mErr } = await supabase.from("tenant_memberships").upsert(
      {
        tenant_id: data.tenant_id,
        user_id: inviteeId,
        status: "INVITED",
        invited_by: userId,
        invited_at: nowIso,
      },
      { onConflict: "tenant_id,user_id" },
    );
    if (mErr) throw mErr;

    // Role defaults ({}) unless customised; the database trigger applies the same normalisation.
    const permissions = data.permissions
      ? normalizeStaffPermissions(data.role, data.permissions)
      : {};

    // role_assignments — PENDING (is_active: false) until accepted.
    const { data: ra, error: rErr } = await supabase
      .from("role_assignments")
      .insert({
        tenant_id: data.tenant_id,
        user_id: inviteeId,
        role: data.role,
        property_id: data.property_id ?? null,
        block_id: data.block_id ?? null,
        is_active: false,
        granted_by: userId,
        granted_at: nowIso,
        permissions,
      })
      .select()
      .single();
    if (rErr) throw staffPermissionWriteError(rErr);

    await writeStaffAudit({
      tenant_id: data.tenant_id,
      property_id: data.property_id ?? null,
      actor_user_id: userId,
      action: "ROLE_GRANTED",
      entity_type: "role_assignments",
      entity_id: ra.id,
      after_data: {
        user_id: inviteeId,
        role: data.role,
        property_id: data.property_id ?? null,
        block_id: data.block_id ?? null,
        is_active: false,
        permissions,
      },
    });

    // Awaited (see the matching comment above) — staff is already saved
    // (tenant_membership + role_assignment above are committed); this only
    // waits for the invite notification job to be queued, not for it to be
    // delivered, and can never fail or meaningfully slow down this response.
    const sent = await sendStaffInviteReporting(supabase, {
      inviteeId,
      email,
      phone,
      role: data.role,
      tenantId: data.tenant_id,
      propertyId: data.property_id,
      referenceId: ra.id,
    });

    return { role_assignment_id: ra.id, invitee_id: inviteeId, resent: false as const, ...sent };
  });

/**
 * Resend the invite notification for a still-pending (not yet accepted,
 * not revoked) role_assignment. Does not touch is_active/status — the
 * invitation stays PENDING until the invitee actually signs in.
 */
export const resendStaffInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { tenant_id: string; role_assignment_id: string }) => d)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: ra, error: raErr } = await supabase
      .from("role_assignments")
      .select("id,user_id,role,property_id,is_active,revoked_at")
      .eq("id", data.role_assignment_id)
      .eq("tenant_id", data.tenant_id)
      .single();
    if (raErr || !ra) throw new Error("Invitation not found");
    if (ra.revoked_at) throw new Error("This invitation was cancelled");
    if (ra.is_active) throw new Error("This person already has active access");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("email,phone")
      .eq("id", ra.user_id)
      .single();

    // Unlike inviteStaff's fire-and-forget (staff creation must never fail on
    // a slow/broken email provider), "resend" IS the email — the admin needs
    // to know if it actually went out. Call the inner sender directly (not
    // the always-succeeds wrapper) and report its real outcome instead of
    // silently claiming success when the provider rejected it.
    try {
      await sendStaffInviteNotificationInner(supabase, {
        inviteeId: ra.user_id,
        email: profile?.email ?? null,
        phone: profile?.phone ?? null,
        role: ra.role,
        tenantId: data.tenant_id,
        propertyId: ra.property_id,
        referenceId: ra.id,
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not send the invitation email";
      console.error("resendStaffInvite: notification failed", e);
      return { ok: false as const, message };
    }

    return { ok: true as const, message: null };
  });

export const listStaff = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d: { tenant_id: string; property_id?: string | null }) => d)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);
    // Delegated staff only — HOSTEL_ADMIN is the account-owner/superset role,
    // not a "staff" member managed from this page (that assignment happens
    // via Super Admin → Tenants, a separate flow this list must not affect).
    let query = supabase
      .from("role_assignments")
      .select("id,user_id,role,property_id,block_id,is_active,granted_at,revoked_at,permissions")
      .eq("tenant_id", data.tenant_id)
      .in("role", ["WARDEN", "ACCOUNTANT"])
      .order("granted_at", { ascending: false });
    // Staff are always invited scoped to the property active at invite time
    // (see inviteStaff's property_id), so filtering the list the same way
    // keeps it in sync with the top-left property/group picker.
    if (data.property_id) query = query.eq("property_id", data.property_id);
    const { data: rows, error } = await query;
    if (error) throw error;

    // `profiles` RLS only lets a user read their own row (auth.uid() = id),
    // so the request-scoped client can never see other staff members' names —
    // every non-self row would silently come back null. This handler is
    // already admin-gated above, so the service-role lookup here is safe.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const ids = Array.from(new Set((rows ?? []).map((r) => r.user_id)));
    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id,full_name,email,phone")
      .in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    const pmap = new Map((profiles ?? []).map((p) => [p.id, p]));
    return (rows ?? []).map((r) => ({ ...r, profile: pmap.get(r.user_id) ?? null }));
  });

export const revokeStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { tenant_id: string; role_assignment_id: string }) => d)
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: ra, error: raFetchErr } = await supabase
      .from("role_assignments")
      .select("id, user_id, property_id, role, is_active")
      .eq("id", data.role_assignment_id)
      .eq("tenant_id", data.tenant_id)
      .maybeSingle();
    if (raFetchErr || !ra) throw new Error("Staff assignment not found");

    const revokedAt = new Date().toISOString();
    const { error } = await supabase
      .from("role_assignments")
      .update({ is_active: false, revoked_by: userId, revoked_at: revokedAt })
      .eq("id", data.role_assignment_id)
      .eq("tenant_id", data.tenant_id);
    if (error) throw error;

    await writeStaffAudit({
      tenant_id: data.tenant_id,
      property_id: ra.property_id,
      actor_user_id: userId,
      action: "ROLE_REVOKED",
      entity_type: "role_assignments",
      entity_id: ra.id,
      before_data: { role: ra.role, is_active: ra.is_active, user_id: ra.user_id },
      after_data: { role: ra.role, is_active: false, revoked_at: revokedAt, user_id: ra.user_id },
    });

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("full_name, phone")
        .eq("id", ra.user_id)
        .maybeSingle();
      const phone = profile?.phone?.trim();
      let propertyName = "property";
      if (ra.property_id) {
        const { data: prop } = await supabase
          .from("properties")
          .select("name")
          .eq("id", ra.property_id)
          .maybeSingle();
        if (prop?.name) propertyName = prop.name;
      }
      if (phone) {
        const variables = {
          name: profile?.full_name ?? "Staff",
          property: propertyName,
        };
        await dispatchNotification(supabase, {
          channel: "SMS",
          templateKey: "staff_access_revoked",
          recipient: { phone },
          variables,
          eventType: "STAFF_ACCESS_REVOKED",
          tenantId: data.tenant_id,
          propertyId: ra.property_id,
          referenceId: ra.id,
        });
        await dispatchNotification(supabase, {
          channel: "WHATSAPP",
          templateKey: "staff_access_revoked",
          recipient: { phone },
          variables,
          eventType: "STAFF_ACCESS_REVOKED",
          tenantId: data.tenant_id,
          propertyId: ra.property_id,
          referenceId: `${ra.id}-whatsapp`,
        });
      }
    } catch (e) {
      console.warn("[revokeStaff] SMS notify failed", e);
    }

    return { ok: true };
  });

const updateStaffSchema = z.object({
  tenant_id: z.string().uuid(),
  role_assignment_id: z.string().uuid(),
  full_name: z.string().trim().min(2).max(120),
  // Optional, same as inviteSchema — a staff member invited without a phone
  // (or whose profile otherwise has none) must stay editable; only a
  // non-empty value is format-checked (min 6).
  phone: z.string().trim().min(6).nullable().optional(),
  // Omitted = leave block scope untouched; null = "all blocks" (property-wide).
  block_id: z.string().uuid().nullable().optional(),
  // Omitted = leave permissions untouched. An explicit {} clears any
  // existing override, reverting the staff member to their role default.
  permissions: staffPermissionsSchema.optional(),
});

export const updateStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => updateStaffSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: ra, error: raErr } = await supabase
      .from("role_assignments")
      .select("user_id, role, property_id, permissions")
      .eq("id", data.role_assignment_id)
      .eq("tenant_id", data.tenant_id)
      .single();
    if (raErr || !ra) throw new Error("Staff member not found");

    // Validate permissions against the row's own role before any write, so a rejected request
    // changes nothing (not even the name / phone).
    let permissions: NonNullable<Json> | undefined;
    const staffRole = isStaffRole(ra.role) ? ra.role : null;
    if (data.permissions !== undefined) {
      // Hostel Admin already has unconditional access to every feature — customizing wouldn't
      // mean anything, and a stray `false` could get read as revoking their own access.
      if (!staffRole) {
        throw new Error("Permissions can only be customized for a Warden or an Accountant");
      }
      try {
        permissions = normalizeStaffPermissions(staffRole, data.permissions);
      } catch (e) {
        if (e instanceof StaffPermissionScopeError || e instanceof StaffPermissionDependencyError) {
          throw new Error(e.message);
        }
        throw e;
      }
    }

    // Editing another person's profile — same RLS blind spot as listStaff,
    // needs the service-role client.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({
        full_name: data.full_name,
        phone: data.phone ? normalizeIndianPhone(data.phone) : null,
      })
      .eq("id", ra.user_id);
    if (error) throw error;

    if (data.block_id !== undefined) {
      const { error: blockErr } = await supabase
        .from("role_assignments")
        .update({ block_id: data.block_id })
        .eq("id", data.role_assignment_id)
        .eq("tenant_id", data.tenant_id);
      if (blockErr) throw blockErr;
    }

    if (permissions !== undefined && staffRole) {
      const { error: permErr } = await supabase
        .from("role_assignments")
        .update({ permissions })
        .eq("id", data.role_assignment_id)
        .eq("tenant_id", data.tenant_id);
      if (permErr) throw staffPermissionWriteError(permErr);
      if (!sameStaffPermissions(staffRole, ra.permissions, permissions)) {
        await writeStaffAudit({
          tenant_id: data.tenant_id,
          property_id: ra.property_id,
          actor_user_id: userId,
          action: "ROLE_PERMISSIONS_UPDATED",
          entity_type: "role_assignments",
          entity_id: data.role_assignment_id,
          before_data: { role: ra.role, permissions: ra.permissions ?? {} },
          after_data: { role: ra.role, permissions },
        });
      }
    }

    return { ok: true };
  });

// The 7 real student-facing modules (see 20260821060645_student_module_permissions.sql)
// — Attendance/Notices are read-only for students, so they have no `_edit`
// key at all; sending one is simply ignored by the CHECK constraint's
// allow-list (it isn't in it), so keep them out of this schema too.
const studentPermissionsSchema = z
  .object({
    student_profile_view: z.boolean(),
    student_profile_edit: z.boolean(),
    student_attendance_view: z.boolean(),
    student_complaints_view: z.boolean(),
    student_complaints_edit: z.boolean(),
    student_notices_view: z.boolean(),
    student_finance_view: z.boolean(),
    student_finance_edit: z.boolean(),
    student_gate_passes_view: z.boolean(),
    student_gate_passes_edit: z.boolean(),
    student_mess_view: z.boolean(),
    student_mess_edit: z.boolean(),
  })
  .partial();

const getStudentPermissionsSchema = z.object({
  tenant_id: z.string().uuid(),
  student_id: z.string().uuid(),
});

export const getStudentPermissions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((d) => getStudentPermissionsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: student, error: sErr } = await supabase
      .from("students")
      .select("profile_id")
      .eq("id", data.student_id)
      .eq("tenant_id", data.tenant_id)
      .single();
    if (sErr || !student) throw new Error("Student not found");
    if (!student.profile_id) return { permissions: {}, linked: false as const };

    const { data: ra } = await supabase
      .from("role_assignments")
      .select("permissions")
      .eq("tenant_id", data.tenant_id)
      .eq("user_id", student.profile_id)
      .eq("role", "STUDENT")
      .order("granted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return { permissions: ra?.permissions ?? {}, linked: true as const };
  });

const updateStudentPermissionsSchema = z.object({
  tenant_id: z.string().uuid(),
  student_id: z.string().uuid(),
  // An explicit {} clears any existing override, reverting every module to
  // its default (Edit — see the migration's column comment).
  permissions: studentPermissionsSchema,
});

/**
 * Admin-only write path for a student's module permissions — same shape as
 * updateStaff's permissions PATCH (client → server fn → RLS-protected
 * update of role_assignments.permissions), not a new privileged flow. A
 * student's STUDENT role_assignments row already exists for every admitted
 * student (created for tenant/property scoping); this only ever updates
 * it, never inserts one, since an unlinked student (no portal account yet)
 * has nothing to gate.
 */
export const updateStudentPermissions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => updateStudentPermissionsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: student, error: sErr } = await supabase
      .from("students")
      .select("profile_id")
      .eq("id", data.student_id)
      .eq("tenant_id", data.tenant_id)
      .single();
    if (sErr || !student) throw new Error("Student not found");
    if (!student.profile_id) {
      throw new Error("Student has no linked portal account yet — nothing to configure");
    }

    const { data: ra, error: raErr } = await supabase
      .from("role_assignments")
      .select("id")
      .eq("tenant_id", data.tenant_id)
      .eq("user_id", student.profile_id)
      .eq("role", "STUDENT")
      .order("granted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (raErr) throw raErr;
    if (!ra) throw new Error("Student has no role assignment on record");

    const { error } = await supabase
      .from("role_assignments")
      .update({ permissions: data.permissions })
      .eq("id", ra.id);
    if (error) throw error;
    return { ok: true };
  });

/**
 * Permanently removes a staff assignment — only one that no longer gives access: a revoked one,
 * or an invitation that was never accepted. Active staff must be revoked first (revokeStaff), so
 * access is always taken away by the audited, reversible step and Delete only tidies the list.
 * The removal itself is audited too.
 */
export const deleteStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z.object({ tenant_id: z.string().uuid(), role_assignment_id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await assertAdmin(supabase, userId, data.tenant_id);

    const { data: ra, error: raFetchErr } = await supabase
      .from("role_assignments")
      .select("id, user_id, property_id, block_id, role, is_active, revoked_at")
      .eq("id", data.role_assignment_id)
      .eq("tenant_id", data.tenant_id)
      .maybeSingle();
    if (raFetchErr || !ra) throw new Error("Staff assignment not found");
    if (ra.role === "HOSTEL_ADMIN") throw new Error("The account owner can't be removed here");
    if (ra.is_active && !ra.revoked_at) {
      throw new Error("Revoke this person's access first — then they can be deleted.");
    }

    const { error } = await supabase
      .from("role_assignments")
      .delete()
      .eq("id", ra.id)
      .eq("tenant_id", data.tenant_id);
    if (error) throw error;

    await writeStaffAudit({
      tenant_id: data.tenant_id,
      property_id: ra.property_id,
      actor_user_id: userId,
      action: "ROLE_DELETED",
      entity_type: "role_assignments",
      entity_id: ra.id,
      before_data: {
        role: ra.role,
        user_id: ra.user_id,
        block_id: ra.block_id,
        is_active: ra.is_active,
        revoked_at: ra.revoked_at,
      },
      after_data: null,
    });
    return { ok: true };
  });

/**
 * Activates any INVITED memberships + inactive role_assignments for the
 * current user (called from post-login). Idempotent. Goes through the
 * fn_activate_my_invites RPC (S4 fix) — see activateOwnInvites. Mobile calls
 * the same RPC directly.
 */
export const activateMyInvites = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await activateOwnInvites(supabase, userId);
    return { ok: true };
  });

// ---------- Settings ----------
// Timezone is the `properties.timezone` COLUMN (read by attendance dates,
// curfew/gate-pass checks, mess menus, the dashboard) — validated with the
// same rule as the property form. Curfew stays in `settings.curfew_time`
// (read by the gate-pass RPC as `::time`, so only a valid HH:MM is accepted).
export const updatePropertySettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => propertySettingsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: prop, error: readError } = await supabase
      .from("properties")
      .select("tenant_id,settings")
      .eq("id", data.property_id)
      .maybeSingle();
    if (readError) throw readError;
    if (!prop) throw new Error("property not found");
    await assertAdmin(supabase, userId, prop.tenant_id);
    const existing: { [key: string]: Json | undefined } =
      typeof prop.settings === "object" && prop.settings !== null && !Array.isArray(prop.settings)
        ? { ...prop.settings }
        : {};
    // An older version of this form shadowed the column into the JSON, where
    // nothing reads it — drop that stale copy so there is one source of truth.
    delete existing.timezone;
    if (data.curfew_time !== undefined) existing.curfew_time = data.curfew_time;
    const settings: NonNullable<Json> = existing;
    const patch: { settings: NonNullable<Json>; timezone?: string } = { settings };
    if (data.timezone !== undefined) patch.timezone = data.timezone;
    const { error } = await supabase
      .from("properties")
      .update(patch)
      .eq("id", data.property_id)
      .eq("tenant_id", prop.tenant_id);
    if (error) throw error;
    return { ok: true, settings, timezone: data.timezone ?? null };
  });

/**
 * Organization (legal entity) details. Empty optional fields are stored as null; an address with
 * no field filled in is stored as null too. The read and the update are both tenant-checked.
 */
export const updateOrganization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => organizationSettingsSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: org, error: readError } = await supabase
      .from("organizations")
      .select("tenant_id")
      .eq("id", data.organization_id)
      .maybeSingle();
    if (readError) throw new Error("We couldn't load the organization. Please try again.");
    if (!org) throw new Error("Organization not found");
    await assertAdmin(supabase, userId, org.tenant_id);

    const address = Object.fromEntries(
      Object.entries(data.registered_address).filter(
        (e): e is [string, string] => typeof e[1] === "string",
      ),
    );
    const { error } = await supabase
      .from("organizations")
      .update({
        legal_name: data.legal_name ?? null,
        gstin: data.gstin ?? null,
        billing_email: data.billing_email ?? null,
        billing_phone: data.billing_phone ?? null,
        registered_address: Object.keys(address).length > 0 ? address : null,
      })
      .eq("id", data.organization_id)
      .eq("tenant_id", org.tenant_id);
    if (error) throw error;
    return { ok: true };
  });
