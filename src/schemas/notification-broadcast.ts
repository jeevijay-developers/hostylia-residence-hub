import { z } from "zod";

/**
 * RT1 in-app inbox broadcast (migration 20261208093000_notifications_broadcast.sql), shared contract
 * with the mobile app: private Realtime topic `user:<auth.uid()>`, event `notification`.
 *
 * Ids only, never PII. Clients treat it as a "something changed" hint and re-read through RLS, so a
 * message that fails to parse still triggers a refresh, it just cannot drive a toast.
 */
export const NOTIFICATION_BROADCAST_EVENT = "notification";
export const notificationBroadcastTopic = (userId: string) => `user:${userId}`;

export const notificationBroadcastSchema = z.object({
  id: z.string().uuid(),
  event_type: z.string(),
  op: z.enum(["INSERT", "UPDATE"]),
  complaint_id: z.string().uuid().optional(),
});
export type NotificationBroadcast = z.infer<typeof notificationBroadcastSchema>;
