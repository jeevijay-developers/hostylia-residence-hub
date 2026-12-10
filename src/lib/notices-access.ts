import { NOTICE_AUDIENCES, type NoticeAudience } from "@/lib/property-notices";

/**
 * Which app section the shared Notices workspace (src/components/hostel/notices/*) is rendered in.
 * UI gating only: every write goes through the notice server functions (src/lib/notice.functions.ts,
 * src/lib/notice-defaults.ts), which run through the caller's own client, so the notices RLS policies
 * stay the real boundary.
 */
export type NoticesArea = "admin" | "warden" | "accountant";

/**
 * Which existing notices an action applies to:
 *  - ALL:  every notice of the property.
 *  - OWN:  only notices the signed-in user created (notices.created_by = auth.uid()).
 *  - NONE: none.
 */
export type NoticeScope = "ALL" | "OWN" | "NONE";

/** What the signed-in staff member may do in the Notices workspace. */
export interface NoticesPermissions {
  /**
   * See the property's notices. SELECT policies: "notices author or admin manage" (author, or
   * can_manage_notices for the property) plus "notices read published in tenant" (published ones).
   */
  canView: boolean;
  /**
   * Create notice + Publish now. "notices insert by warden or admin": created_by = auth.uid() AND
   * can_manage_notices(uid, tenant, property); publishNotice also checks the property is in the tenant.
   */
  canCreate: boolean;
  /** Schedule a notice for later: the same INSERT policy as canCreate (status SCHEDULED). */
  canSchedule: boolean;
  /**
   * Edit an existing notice. "notices update by author or admin": UPDATE USING (created_by = auth.uid()
   * OR is_hostel_admin(uid, tenant, property)); editNotice writes through the caller's client.
   */
  editScope: NoticeScope;
  /** Archive / Restore: archiveNotice / restoreNotice are UPDATEs under the same policy as edit. */
  archiveScope: NoticeScope;
  /** Delete: deleteNotice is a soft delete (deleted_at), an UPDATE under the same policy as edit. */
  deleteScope: NoticeScope;
  /**
   * Audiences the form offers. publishNotice / editNotice accept every audience for anyone who passes
   * can_manage_notices (no per-role audience restriction exists server-side); CUSTOM additionally runs
   * assertNoticeAudienceAccess (can_manage_notices for the property) and validates each resident / block.
   */
  audiences: readonly NoticeAudience[];
  /**
   * Change the property's default broadcast channels. setNoticeDefaultChannels: has_tenant_role
   * HOSTEL_ADMIN only (plus the properties UPDATE policy).
   */
  canChangeDefaultChannels: boolean;
  /**
   * null: SMS / WhatsApp / Email follow the provider status (getNoticeChannelAvailability). A reason:
   * those channels are unavailable to this user whatever the providers say, because both the provider
   * check and publishNotice's assertChannelsAvailable (assertNoticeStaff) admit only HOSTEL_ADMIN and
   * WARDEN. In-app stays available.
   */
  externalChannelsUnavailableReason: string | null;
}

/** Hostel Admin: every Notices action (each still re-checked server-side). */
export const ADMIN_NOTICES_PERMISSIONS: NoticesPermissions = {
  canView: true,
  canCreate: true,
  canSchedule: true,
  editScope: "ALL",
  archiveScope: "ALL",
  deleteScope: "ALL",
  audiences: NOTICE_AUDIENCES,
  canChangeDefaultChannels: true,
  externalChannelsUnavailableReason: null,
};

/**
 * A Warden's Notices permissions from their effective permission keys (`useWardenPermissions().can`,
 * which mirrors the SQL checkers — see warden-permissions.ts) and their assignment's block scope.
 *
 * - `notices` is the only permission key (can_manage_notices -> has_operational_permission_scope(...,
 *   block NULL, 'notices')). It is off by default for a Warden (staff permission catalog, PRM1): only
 *   when the Hostel Admin customises the Warden's permissions and turns Notices on.
 * - That checker is called with block NULL, so a block-scoped Warden (role_assignments.block_id set)
 *   never passes it: they can read published notices but cannot create / schedule them.
 * - Edit / Archive / Restore / Delete: the notices UPDATE policy lets a Warden change only notices
 *   they created themselves (only Hostel Admins may change anyone's).
 * - Default channels are Hostel-Admin-only.
 */
export function wardenNoticesPermissions(
  can: (key: string) => boolean,
  opts: { blockId: string | null },
): NoticesPermissions {
  const canManage = can("notices") && opts.blockId === null;
  return {
    canView: can("notices"),
    canCreate: canManage,
    canSchedule: canManage,
    // The UPDATE policy checks authorship only (no permission key), so it is always "own notices".
    editScope: "OWN",
    archiveScope: "OWN",
    deleteScope: "OWN",
    audiences: NOTICE_AUDIENCES,
    canChangeDefaultChannels: false,
    externalChannelsUnavailableReason: null,
  };
}

/** Why an Accountant can't pick SMS / WhatsApp / Email (see externalChannelsUnavailableReason). */
const ACCOUNTANT_EXTERNAL_CHANNELS_REASON = "Only Hostel Admins and Wardens can send this";

/**
 * An Accountant's Notices permissions from their effective permission keys
 * (`useAccountantPermissions().can`) and their assignment's block scope. Under the staff permission
 * catalog (PRM1) `notices` is a Warden-only key: an Accountant can never hold it (the database
 * rejects storing it and can_manage_notices ignores it), so `can("notices")` is always false and
 * the rules below only describe what the shared SQL would do:
 *
 * - View / Create / Schedule: can_manage_notices (`notices`, checked with block NULL, so a block-scoped
 *   assignment never passes it) — the SELECT "notices author or admin manage" and the INSERT
 *   "notices insert by warden or admin" policies.
 * - Edit / Archive / Restore / Delete: own notices only (UPDATE policy: author or Hostel Admin).
 * - Channels: In-app only. getNoticeChannelAvailability and publishNotice's external-channel check
 *   (assertNoticeStaff) admit only HOSTEL_ADMIN / WARDEN, so SMS / WhatsApp / Email are shown as
 *   unavailable with the reason instead of failing on send.
 * - Default channels are Hostel-Admin-only.
 */
export function accountantNoticesPermissions(
  can: (key: string) => boolean,
  opts: { blockId: string | null },
): NoticesPermissions {
  const canManage = can("notices") && opts.blockId === null;
  return {
    canView: can("notices"),
    canCreate: canManage,
    canSchedule: canManage,
    editScope: "OWN",
    archiveScope: "OWN",
    deleteScope: "OWN",
    audiences: NOTICE_AUDIENCES,
    canChangeDefaultChannels: false,
    externalChannelsUnavailableReason: ACCOUNTANT_EXTERNAL_CHANNELS_REASON,
  };
}

/** Whether `scope` covers this notice for the signed-in user. */
export function scopeAllows(
  scope: NoticeScope,
  notice: { created_by: string | null },
  currentUserId: string | null | undefined,
): boolean {
  if (scope === "ALL") return true;
  if (scope === "NONE") return false;
  return !!currentUserId && notice.created_by === currentUserId;
}

/** Per-notice actions the signed-in user may take (UI only; RLS re-checks every write). */
export interface NoticeRowAccess {
  canEdit: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canDelete: boolean;
}

export function noticeRowAccess(
  permissions: NoticesPermissions,
  notice: { created_by: string | null },
  currentUserId: string | null | undefined,
): NoticeRowAccess {
  const archive = scopeAllows(permissions.archiveScope, notice, currentUserId);
  return {
    canEdit: scopeAllows(permissions.editScope, notice, currentUserId),
    canArchive: archive,
    canRestore: archive,
    canDelete: scopeAllows(permissions.deleteScope, notice, currentUserId),
  };
}
