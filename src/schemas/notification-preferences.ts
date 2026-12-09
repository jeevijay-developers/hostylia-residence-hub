import { z } from "zod";

/**
 * Notification preferences (owner decision D-ADMIN-GATE, migration
 * 20261208092000_notification_preferences_and_gate_escalation.sql, contract B23).
 *
 * Push categories are the Android channel ids of the mobile app (contract section 1.4); muting one
 * stops the PUSH for that category in this workspace, never the in-app bell row. Critical gate
 * events (a child's out / in / late, an overdue return, an escalated gate pass) are always pushed.
 */
export const PUSH_CATEGORIES = [
  "gate",
  "fees",
  "complaints",
  "notices",
  "chat",
  "general",
] as const;
export const pushCategorySchema = z.enum(PUSH_CATEGORIES);
export type PushCategory = z.infer<typeof pushCategorySchema>;

/** `fn_get_notification_preferences` / `fn_update_notification_preferences` response. */
export const notificationPreferencesSchema = z.object({
  tenant_id: z.string().uuid(),
  /** Effective (stored flag AND the caller is still a Hostel Admin of the tenant). */
  gate_pass_requests_all: z.boolean(),
  late_returns_all: z.boolean(),
  // Unknown values from a newer server are dropped rather than failing the whole screen.
  push_muted_categories: z
    .array(z.string())
    .transform((values) =>
      values.filter((v): v is PushCategory => pushCategorySchema.safeParse(v).success),
    ),
  can_opt_in_gate_alerts: z.boolean(),
  critical_event_types: z.array(z.string()).default([]),
  gate_escalation_default_minutes: z.number().int().positive().default(30),
  updated_at: z.string().nullable().default(null),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

/** Arguments of `fn_update_notification_preferences`; an omitted field is left unchanged. */
export const notificationPreferencesUpdateSchema = z
  .object({
    tenantId: z.string().uuid().nullable(),
    gatePassRequestsAll: z.boolean().optional(),
    lateReturnsAll: z.boolean().optional(),
    pushMutedCategories: z.array(pushCategorySchema).max(PUSH_CATEGORIES.length).optional(),
  })
  .strict();
export type NotificationPreferencesUpdate = z.infer<typeof notificationPreferencesUpdateSchema>;
