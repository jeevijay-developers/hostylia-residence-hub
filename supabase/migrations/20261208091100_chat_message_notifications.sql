-- =============================================================================
-- B8 (Mobile v2 backend contract), trigger half: chat message -> in-app notification.
--
-- Before: inserting into messages told nobody, so the B16 push pipeline (which pushes new IN_APP
-- notification rows) never pushed chat messages. The open-parent-chat Edge Function (the other half of
-- B8) ships separately.
--
-- After: trg_messages_notify (AFTER INSERT ON messages) enqueues one CHAT_MESSAGE in-app row for every
-- participant of the conversation who has not left, except the sender. Same mechanism as
-- 20261208090300_gate_kyc_notification_triggers.sql: SECURITY DEFINER, fn_enqueue_in_app_notification
-- (status DELIVERED, ON CONFLICT (tenant_id, idempotency_key) DO NOTHING), the whole body wrapped in
-- BEGIN ... EXCEPTION WHEN OTHERS THEN RAISE WARNING so a notification problem never fails or rolls
-- back the message insert.
--
-- Row (contract B8 / section 1.1):
--   event_type 'CHAT_MESSAGE', template_key 'chat_message',
--   idempotency_key 'chat_message:{message_id}:{recipient_user_id}'
--   payload { title, body, audience, conversation_id, message_id, student_id, conversation_type }
--     title    = sender's profiles.full_name; a staff sender gets a role suffix:
--                "{name} (Warden)" for WARDEN, "{name} (Admin)" for HOSTEL_ADMIN / SUPER_ADMIN.
--     body     = first 120 characters of the message body, or 'Sent an attachment' when it has none.
--     audience = the recipient's participant_role, HOSTEL_ADMIN / SUPER_ADMIN mapped to ADMIN.
--   SYSTEM messages and soft-deleted rows are not notified (they are not written by a person).
--
-- Privacy: the message preview appears in the bell and in push. Accepted for chat by the contract
-- (owner may veto; then drop 'body' to a fixed 'New message').
--
-- Recipient re-check (Phase 6 role-mapping audit, 2026-12-08): a participant row outlives the access that
-- created it, so every recipient is re-checked at send time and a stale participant is skipped:
--   PARENT        a live student_guardians link to the conversation's student in this tenant
--                 (unlinked_at IS NULL, sg.portal_access_enabled, g.portal_access_enabled, g.deleted_at IS NULL)
--                 -- the is_guardian_of_student rule. No student on the conversation -> no row.
--   WARDEN /      an active, unrevoked role_assignment of that role in this tenant, tenant-wide or for the
--   HOSTEL_ADMIN  message's property.
--   other roles   unchanged.
-- So an unlinked / portal-disabled parent or a removed warden is never pushed a chat preview.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_notify_chat_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_id        uuid;
  v_conversation_type text;
  v_sender_name       text;
  v_sender_role       text;
  v_title             text;
  v_body              text;
  rec                 record;
BEGIN
  BEGIN
    IF NEW.message_type = 'SYSTEM' OR NEW.deleted_at IS NOT NULL THEN
      RETURN NEW;
    END IF;

    SELECT c.student_id, c.conversation_type
      INTO v_student_id, v_conversation_type
      FROM public.conversations c
     WHERE c.id = NEW.conversation_id;

    SELECT NULLIF(btrim(p.full_name), '') INTO v_sender_name
      FROM public.profiles p
     WHERE p.id = NEW.sender_user_id;

    SELECT cp.participant_role::text INTO v_sender_role
      FROM public.conversation_participants cp
     WHERE cp.conversation_id = NEW.conversation_id
       AND cp.user_id = NEW.sender_user_id
     ORDER BY cp.joined_at DESC
     LIMIT 1;

    v_title := coalesce(v_sender_name, 'New message')
      || CASE
           WHEN v_sender_role = 'WARDEN' THEN ' (Warden)'
           WHEN v_sender_role IN ('HOSTEL_ADMIN', 'SUPER_ADMIN') THEN ' (Admin)'
           ELSE ''
         END;

    v_body := NULLIF(btrim(coalesce(NEW.body, '')), '');
    v_body := CASE WHEN v_body IS NULL THEN 'Sent an attachment' ELSE left(v_body, 120) END;

    FOR rec IN
      SELECT DISTINCT ON (cp.user_id) cp.user_id, cp.participant_role::text AS role
        FROM public.conversation_participants cp
       WHERE cp.conversation_id = NEW.conversation_id
         AND cp.left_at IS NULL
         AND cp.user_id <> NEW.sender_user_id
       ORDER BY cp.user_id, cp.joined_at DESC
    LOOP
      -- Stale participants (see header): the access that added them is gone.
      IF rec.role = 'PARENT' AND NOT EXISTS (
           SELECT 1
             FROM public.student_guardians sg
             JOIN public.guardians g ON g.id = sg.guardian_id
            WHERE sg.student_id = v_student_id
              AND sg.tenant_id = NEW.tenant_id
              AND sg.unlinked_at IS NULL
              AND sg.portal_access_enabled IS TRUE
              AND g.portal_access_enabled IS TRUE
              AND g.deleted_at IS NULL
              AND g.profile_id = rec.user_id) THEN
        CONTINUE;
      END IF;
      IF rec.role IN ('WARDEN', 'HOSTEL_ADMIN') AND NOT EXISTS (
           SELECT 1
             FROM public.role_assignments ra
            WHERE ra.user_id = rec.user_id
              AND ra.tenant_id = NEW.tenant_id
              AND ra.role::text = rec.role
              AND ra.is_active = true
              AND ra.revoked_at IS NULL
              AND (ra.property_id IS NULL OR NEW.property_id IS NULL OR ra.property_id = NEW.property_id)) THEN
        CONTINUE;
      END IF;

      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, rec.user_id,
        'CHAT_MESSAGE', 'chat_message',
        jsonb_build_object(
          'title', v_title,
          'body', v_body,
          'audience', CASE WHEN rec.role IN ('HOSTEL_ADMIN', 'SUPER_ADMIN') THEN 'ADMIN' ELSE rec.role END,
          'conversation_id', NEW.conversation_id,
          'message_id', NEW.id,
          'student_id', v_student_id,
          'conversation_type', v_conversation_type
        ),
        'chat_message:' || NEW.id::text || ':' || rec.user_id::text
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_chat_message failed for message %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_notify_chat_message() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_messages_notify ON public.messages;
CREATE TRIGGER trg_messages_notify
  AFTER INSERT ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_notify_chat_message();

INSERT INTO public.backend_capabilities (key) VALUES ('B8') ON CONFLICT DO NOTHING;
