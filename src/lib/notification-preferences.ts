import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { useResolvedRole } from "@/lib/user-role";
import {
  notificationPreferencesSchema,
  notificationPreferencesUpdateSchema,
  type NotificationPreferences,
  type NotificationPreferencesUpdate,
} from "@/schemas/notification-preferences";

/**
 * The signed-in user's notification preferences (D-ADMIN-GATE, contract B23), read and written
 * through the self-only SECURITY DEFINER RPCs `fn_get_notification_preferences` /
 * `fn_update_notification_preferences` (migration 20261208092000). The RPCs take the identity from
 * auth.uid() and validate the tenant against the caller's own memberships, so the browser client is
 * the right client here (no service role, no server function needed: nothing privileged happens).
 *
 * `tenantId` null = the caller's most recent workspace (parents have no tenant in useResolvedRole).
 *
 * Until the migration is deployed the RPCs do not exist (PGRST202): the query resolves to
 * `{ status: "unavailable" }` and the settings card hides itself.
 */

type RpcError = { code?: string; message: string; hint?: string | null };
type UntypedRpc = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: RpcError | null }>;
};

/** Not in the generated DB types until they are regenerated after the migration. */
function untyped(): UntypedRpc {
  return supabase as unknown as UntypedRpc;
}

function isNotDeployed(error: RpcError): boolean {
  return error.code === "PGRST202" || error.code === "42883";
}

export type NotificationPreferencesState =
  { status: "available"; preferences: NotificationPreferences } | { status: "unavailable" };

/** Safe English text for the RPC's machine codes (contract section 0.3). */
export function notificationPreferencesErrorMessage(error: unknown): string {
  const hint =
    typeof error === "object" && error !== null && "hint" in error
      ? (error as { hint?: unknown }).hint
      : null;
  switch (hint) {
    case "PREFS_OPT_IN_FORBIDDEN":
      return "Only a Hostel Admin can turn on these gate alerts.";
    case "PREFS_TENANT_FORBIDDEN":
      return "You are not a member of this workspace.";
    case "PREFS_CATEGORY_INVALID":
      return "That notification category is not supported.";
    case "PREFS_NO_WORKSPACE":
      return "No workspace was found for your account.";
    default:
      return "Couldn't save your notification settings. Please try again.";
  }
}

class PreferencesRpcError extends Error {
  readonly code: string | null;
  readonly hint: string | null;
  constructor(error: RpcError) {
    super(error.message);
    this.name = "PreferencesRpcError";
    this.code = error.code ?? null;
    this.hint = error.hint ?? null;
  }
}

export function notificationPreferencesQueryKey(userId: string | null, tenantId: string | null) {
  return ["notification-preferences", userId, tenantId] as const;
}

export function useNotificationPreferences() {
  const role = useResolvedRole();
  const userId = role.data?.userId ?? null;
  const tenantId = role.data?.tenantId ?? null;
  const query = useQuery({
    queryKey: notificationPreferencesQueryKey(userId, tenantId),
    enabled: !!userId && role.data?.role !== "SUPER_ADMIN",
    queryFn: async (): Promise<NotificationPreferencesState> => {
      const { data, error } = await untyped().rpc("fn_get_notification_preferences", {
        p_tenant_id: tenantId,
      });
      if (error) {
        if (isNotDeployed(error)) return { status: "unavailable" };
        throw new PreferencesRpcError(error);
      }
      return { status: "available", preferences: notificationPreferencesSchema.parse(data) };
    },
    staleTime: 60_000,
  });
  return { ...query, userId, tenantId, role: role.data?.role ?? null };
}

/**
 * One setting at a time (each switch saves on change). The cache is updated from the server's
 * answer, never optimistically, so a refused change (e.g. a revoked admin) snaps back.
 */
export function useUpdateNotificationPreferences(userId: string | null, tenantId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: Omit<NotificationPreferencesUpdate, "tenantId">,
    ): Promise<NotificationPreferences> => {
      const parsed = notificationPreferencesUpdateSchema.parse({ ...input, tenantId });
      const { data, error } = await untyped().rpc("fn_update_notification_preferences", {
        p_tenant_id: parsed.tenantId,
        p_gate_pass_requests_all: parsed.gatePassRequestsAll ?? null,
        p_late_returns_all: parsed.lateReturnsAll ?? null,
        p_push_muted_categories: parsed.pushMutedCategories ?? null,
      });
      if (error) throw new PreferencesRpcError(error);
      return notificationPreferencesSchema.parse(data);
    },
    onSuccess: (preferences) => {
      const next: NotificationPreferencesState = { status: "available", preferences };
      qc.setQueryData(notificationPreferencesQueryKey(userId, tenantId), next);
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: notificationPreferencesQueryKey(userId, tenantId) });
    },
  });
}
