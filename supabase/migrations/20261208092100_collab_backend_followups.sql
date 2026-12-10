-- =============================================================================
-- B24 (Mobile v2 backend contract, "Collab" step, 2026-12-08): backend follow-ups that earlier phases
-- deferred, so web and mobile run one product on one set of rules.
--
-- Apply order: after 20261208092000 (B23). Every object it replaces exists by then (the deployed
-- definitions were read with pg_get_functiondef on 2026-12-08 and are reproduced with only the listed
-- changes).
--
--   1. Recipient hardening. Staff recipient queries checked role_assignments.is_active but not
--      revoked_at (web revocation sets both, but a row revoked any other way kept getting alerts), and
--      never skipped SUSPENDED / DISABLED profiles. Now: is_active AND revoked_at IS NULL AND the profile
--      is not suspended, in
--        fn_notify_admins_complaint_created   (COMPLAINT_CREATED, admins)
--        fn_notify_admins_complaint_resolved  (COMPLAINT_RESOLVED, admins; ALSO now property-scoped: an
--                                              admin scoped to another property was told before, and the
--                                              body is exception-safe like every other trigger)
--        fn_notify_complaint_message          (COMPLAINT_MESSAGE, the admin branch)
--        fn_notify_leave_event / fn_notify_move_out_event (LEAVE_* / MOVE_OUT_* staff rows)
--        fn_notify_refund_status_change       (REFUND_PENDING_VERIFICATION / _APPROVAL; exception-safe;
--                                              payloads now carry refund_id + student_id everywhere;
--                                              outcome rows to a staff initiator carry audience ADMIN /
--                                              ACCOUNTANT / WARDEN by the initiator's role at the property)
--        fn_complaint_auto_assign             (never auto-assigns a revoked / suspended warden, or one whose
--                                              `complaints` permission is switched off)
--        fn_complaint_validate_assignee       (a revoked assignment is not a valid assignee)
--      (GATE_PASS_REQUESTED / LATE_ENTRY were fixed in B23.)
--   2. fn_property_staff_directory(property, user_ids[]): names of a property's staff for assignment
--      lists and "assigned to" labels on web and mobile. Minimal columns (no phone / email); callable by
--      the property's Hostel Admins, wardens and accountants only.
--   3. Complaint status audit: an AFTER UPDATE trigger writes COMPLAINT_STATUS_CHANGED to audit_logs for
--      every status change, whoever makes it (warden direct RLS update on mobile, web, RPCs, cron). Web
--      stops writing its own service-role COMPLAINT_STATUS_CHANGED_BY_STAFF row once 'B24' is live.
--   4. Refund request idempotency: refunds.client_request_id + unique (tenant, key) + a BEFORE INSERT
--      trigger that turns a replay into SQLSTATE 23505 / HINT REFUND_IDEMPOTENT_REPLAY (DETAIL = the
--      existing refund id) BEFORE the balance guard can report a misleading "exceeds" error.
--      (Refund approve/reject audit lives inside fn_approve_refund, migration 20261208091500.)
--   5. PAYMENT_RECEIVED: one in-app row per captured payment to the student and every linked guardian
--      who may see the child's fees, from a trigger on payments, so Razorpay webhook, cash / cheque
--      (web + mobile) and any future source notify identically. receipt.ts stops sending its in-app
--      PAYMENT_RECEIPT row once 'B24' is live (email / WhatsApp receipts unchanged).
--   6. Plan expiry: fn_scan_subscription_expiry (cron 'subscription-expiry-scan', daily 09:00 IST) tells
--      each tenant's Hostel Admins once per state (ENDING_SOON 1-7 days, ENDS_TODAY, ENDED) per period,
--      using the web PlanExpiryBanner rule (IST calendar days, TRIAL -> trial_ends_at, CANCELLED never).
--   7. D-TAKEOVER: fn_post_login_link never re-links a guardian record that is linked to ANOTHER profile.
--      It opens a guardian_link_reviews item (one OPEN item per guardian + claimant; a DISMISS stands for
--      as long as the record keeps the same owner), audits GUARDIAN_LINK_CONFLICT and notifies the Hostel
--      Admins who answer for the guardian (tenant-wide, or scoped to a property of one of the guardian's
--      live children: fn_admin_answers_for_guardian; the same rule gates reading and resolving). An admin
--      resolves it with fn_resolve_guardian_link_review (RELINK / DISMISS, reason required, audited).
--      20261208092300 makes that RPC the only end-user path that can move guardians.profile_id.
--   8. fn_attendance_day_roster: the attendance day roster (status precedence ON_LEAVE > OUT_PASS > saved
--      mark > NOT_MARKED), block-scoped by can_view_attendance, searched, filtered and paged on the server.
--   9. Realtime: tables whose screens only polled are added to supabase_realtime (RLS decides what each
--      subscriber receives).
--  10. backend_capabilities 'B24'.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- Every notification trigger body is wrapped in BEGIN ... EXCEPTION WHEN OTHERS THEN RAISE WARNING, so a
-- notification problem never fails or rolls back the business write.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Shared helper: an active, unrevoked, not-suspended staff user (internal)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_profile_is_reachable(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.profiles pr
                      WHERE pr.id = p_user_id AND pr.status IN ('SUSPENDED', 'DISABLED'))
$$;

REVOKE ALL ON FUNCTION public.fn_profile_is_reachable(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_profile_is_reachable(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 1. Recipient hardening
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_notify_admins_complaint_created()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_student text;
  v_property text;
  v_admin uuid;
BEGIN
  BEGIN
    SELECT CASE WHEN NEW.is_anonymous THEN 'Anonymous student' ELSE s.full_name END
      INTO v_student FROM public.students s WHERE s.id = NEW.student_id;
    SELECT pr.name INTO v_property FROM public.properties pr WHERE pr.id = NEW.property_id;

    FOR v_admin IN
      SELECT DISTINCT ra.user_id FROM public.role_assignments ra
       WHERE ra.tenant_id = NEW.tenant_id
         AND ra.role = 'HOSTEL_ADMIN' AND ra.is_active = true
         AND ra.revoked_at IS NULL
         AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
         AND ra.user_id IS NOT NULL
         AND public.fn_profile_is_reachable(ra.user_id)
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, v_admin,
        'COMPLAINT_CREATED', 'complaint_created_admin',
        jsonb_build_object(
          'title', 'New complaint',
          'body', coalesce(v_student, 'Student') || ' · ' || NEW.title || ' · ' || coalesce(v_property, ''),
          'student_name', v_student,
          'complaint_title', NEW.title,
          'property_name', v_property,
          'complaint_id', NEW.id,
          'complaint_number', NEW.complaint_number,
          'audience', 'ADMIN'
        ),
        'complaint_created:' || NEW.id || ':' || v_admin
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_admins_complaint_created failed for complaint %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $function$;

-- Changes vs live: revoked_at / suspended filter, property scope (was tenant-wide), exception-safe,
-- audience 'ADMIN' in the payload (contract 1.1).
CREATE OR REPLACE FUNCTION public.fn_notify_admins_complaint_resolved()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  admin_id uuid;
  resolver_label text;
BEGIN
  BEGIN
    IF NEW.resolved_by IS NOT NULL THEN
      IF public.is_super_admin(NEW.resolved_by) THEN
        resolver_label := 'Super Admin';
      ELSE
        SELECT p.full_name INTO resolver_label FROM public.profiles p WHERE p.id = NEW.resolved_by;
      END IF;
    END IF;

    FOR admin_id IN
      SELECT DISTINCT ra.user_id FROM public.role_assignments ra
       WHERE ra.tenant_id = NEW.tenant_id AND ra.role = 'HOSTEL_ADMIN' AND ra.is_active = true
         AND ra.revoked_at IS NULL
         AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
         AND ra.user_id IS DISTINCT FROM NEW.resolved_by
         AND ra.user_id IS NOT NULL
         AND public.fn_profile_is_reachable(ra.user_id)
    LOOP
      INSERT INTO public.notifications (
        tenant_id, property_id, recipient_user_id, event_type, channel,
        template_key, payload, status, sent_at, delivered_at, idempotency_key
      ) VALUES (
        NEW.tenant_id, NEW.property_id, admin_id, 'COMPLAINT_RESOLVED', 'IN_APP',
        'complaint_resolved_admin',
        jsonb_build_object(
          'title', 'Complaint resolved',
          'body', NEW.title,
          'complaint_number', NEW.complaint_number,
          'complaint_id', NEW.id,
          'resolved_by', NEW.resolved_by,
          'resolved_by_label', resolver_label,
          'audience', 'ADMIN'
        ),
        'DELIVERED', now(), now(),
        'complaint_resolved:' || NEW.id || ':' || admin_id
      )
      ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_admins_complaint_resolved failed for complaint %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

-- Change vs live: the HOSTEL_ADMIN branch also needs revoked_at IS NULL (the profile status check below
-- already skipped suspended users).
CREATE OR REPLACE FUNCTION public.fn_notify_complaint_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  c record;
  v_student_user uuid;
  v_sender text;
  v_role_label text;
  v_preview text;
  r record;
  v_audience text;
  v_status text;
  v_email text;
  v_key text;
  v_new uuid;
BEGIN
  -- only the three roles in the spec have defined routing (others, e.g. accountant, notify nobody)
  IF NEW.author_role IS NULL THEN RETURN NEW; END IF;

  BEGIN
    SELECT id, tenant_id, property_id, student_id, assigned_to, complaint_number, title, is_anonymous
      INTO c FROM public.complaints WHERE id = NEW.complaint_id;
    IF NOT FOUND THEN RETURN NEW; END IF;
    SELECT s.profile_id INTO v_student_user FROM public.students s WHERE s.id = c.student_id;

    v_role_label := CASE NEW.author_role WHEN 'STUDENT' THEN 'Student' WHEN 'WARDEN' THEN 'Warden' ELSE 'Admin' END;
    SELECT p.full_name INTO v_sender FROM public.profiles p WHERE p.id = NEW.author_user_id;
    -- an anonymous complaint never reveals who its student is
    IF c.is_anonymous AND NEW.author_role = 'STUDENT' THEN v_sender := 'Anonymous student'; END IF;
    v_sender := coalesce(nullif(btrim(v_sender), ''), v_role_label);
    v_preview := left(regexp_replace(coalesce(NEW.body, ''), '\s+', ' ', 'g'), 140);
    IF length(coalesce(NEW.body, '')) > 140 THEN v_preview := v_preview || '…'; END IF;

    FOR r IN
      SELECT DISTINCT ON (u.user_id) u.user_id
        FROM (
          SELECT v_student_user AS user_id WHERE NEW.author_role IN ('WARDEN', 'ADMIN')
          UNION ALL
          SELECT c.assigned_to WHERE NEW.author_role IN ('STUDENT', 'ADMIN')
          UNION ALL
          SELECT ra.user_id FROM public.role_assignments ra
           WHERE NEW.author_role = 'STUDENT'
             AND ra.tenant_id = c.tenant_id AND ra.role = 'HOSTEL_ADMIN'::app_role AND ra.is_active = true
             AND ra.revoked_at IS NULL
             AND (ra.property_id IS NULL OR ra.property_id = c.property_id)
        ) u
       WHERE u.user_id IS NOT NULL AND u.user_id <> NEW.author_user_id          -- never the sender
    LOOP
      BEGIN
        -- recipient's own verified role decides where the notification link goes
        v_audience := public.fn_complaint_comment_author_role(r.user_id, NEW.complaint_id);
        IF v_audience IS NULL THEN CONTINUE; END IF;

        SELECT p.status, p.email::text INTO v_status, v_email FROM public.profiles p WHERE p.id = r.user_id;
        IF v_status IS NULL OR v_status IN ('SUSPENDED', 'DISABLED') THEN CONTINUE; END IF;

        -- must be able to open this conversation
        IF v_audience = 'STUDENT' THEN
          IF NOT public.can_student_view_complaints(r.user_id, c.student_id) THEN CONTINUE; END IF;
        ELSIF NOT public.can_view_complaints(r.user_id, c.tenant_id, c.property_id) THEN
          CONTINUE;
        END IF;

        v_key := 'complaint_message:' || NEW.id || ':' || r.user_id;
        v_new := public.fn_enqueue_in_app_notification(
          c.tenant_id, c.property_id, r.user_id,
          'COMPLAINT_MESSAGE', 'complaint_message',
          jsonb_build_object(
            'title', v_sender || ' (' || v_role_label || ') sent a message',
            'body', c.complaint_number || ' · ' || v_preview,
            'sender_name', v_sender,
            'sender_role', v_role_label,
            'message_preview', v_preview,
            'complaint_id', c.id,
            'complaint_number', c.complaint_number,
            'complaint_title', c.title,
            'comment_id', NEW.id,
            'audience', v_audience
          ),
          v_key
        );

        -- EMAIL only for a newly created in-app row (a replay must not re-send) and only with an address on file
        IF v_new IS NOT NULL AND v_email IS NOT NULL THEN
          -- own sub-block: an email problem must not roll back the in-app notification created above
          BEGIN
            PERFORM public.fn_dispatch_notification(
              'EMAIL', 'complaint_message',
              jsonb_build_object('email', v_email),
              jsonb_build_object(
                'sender_name', v_sender, 'sender_role', v_role_label, 'message_preview', v_preview,
                'complaint_number', c.complaint_number, 'complaint_title', c.title
              ),
              'COMPLAINT_MESSAGE', c.tenant_id, c.property_id, v_key
            );
          EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'complaint message email to % failed for comment %: %', r.user_id, NEW.id, SQLERRM;
          END;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'complaint message notification to % failed for comment %: %', r.user_id, NEW.id, SQLERRM;
      END;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_complaint_message failed for comment %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $function$;

-- Changes vs live: revoked_at / suspended filter; the whole body is exception-safe (the leave request /
-- review that called it must never fail because a notification could not be written).
CREATE OR REPLACE FUNCTION public.fn_notify_leave_event(
  p_tenant_id uuid, p_property_id uuid, p_block_id uuid, p_student_profile_id uuid, p_event text,
  p_key text, p_staff_title text, p_staff_body text, p_student_title text, p_student_body text,
  p_payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE v_recipient uuid;
BEGIN
  BEGIN
    IF p_staff_title IS NOT NULL THEN
      FOR v_recipient IN
        SELECT DISTINCT ra.user_id FROM public.role_assignments ra
        WHERE ra.tenant_id = p_tenant_id AND ra.is_active = true
          AND ra.revoked_at IS NULL
          AND public.fn_profile_is_reachable(ra.user_id)
          AND (
            (ra.role = 'HOSTEL_ADMIN' AND (ra.property_id IS NULL OR ra.property_id = p_property_id))
            OR (ra.role = 'WARDEN'
                AND public.can_edit_attendance(ra.user_id, p_tenant_id, p_property_id, p_block_id))
          )
      LOOP
        INSERT INTO public.notifications (
          tenant_id, property_id, recipient_user_id, event_type, channel,
          template_key, payload, status, sent_at, delivered_at, idempotency_key
        ) VALUES (
          p_tenant_id, p_property_id, v_recipient, p_event, 'IN_APP',
          lower(p_event),
          p_payload || jsonb_build_object('title', p_staff_title, 'body', p_staff_body),
          'DELIVERED', now(), now(), p_key || ':' || v_recipient
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      END LOOP;
    END IF;

    IF p_student_profile_id IS NOT NULL AND p_student_title IS NOT NULL THEN
      INSERT INTO public.notifications (
        tenant_id, property_id, recipient_user_id, event_type, channel,
        template_key, payload, status, sent_at, delivered_at, idempotency_key
      ) VALUES (
        p_tenant_id, p_property_id, p_student_profile_id, p_event, 'IN_APP',
        lower(p_event) || '_student',
        p_payload || jsonb_build_object('title', p_student_title, 'body', p_student_body),
        'DELIVERED', now(), now(), p_key || ':student'
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_leave_event % failed for key %: %', p_event, p_key, SQLERRM;
  END;
END $function$;

CREATE OR REPLACE FUNCTION public.fn_notify_move_out_event(
  p_tenant_id uuid, p_property_id uuid, p_block_id uuid, p_student_profile_id uuid, p_event text,
  p_key text, p_staff_title text, p_staff_body text, p_student_title text, p_student_body text,
  p_payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE v_recipient uuid;
BEGIN
  BEGIN
    FOR v_recipient IN
      SELECT DISTINCT ra.user_id FROM public.role_assignments ra
      WHERE ra.tenant_id = p_tenant_id AND ra.is_active = true
        AND ra.revoked_at IS NULL
        AND public.fn_profile_is_reachable(ra.user_id)
        AND (
          (ra.role = 'HOSTEL_ADMIN' AND (ra.property_id IS NULL OR ra.property_id = p_property_id))
          OR (ra.role = 'WARDEN'
              AND public.can_edit_allocations(ra.user_id, p_tenant_id, p_property_id, p_block_id))
        )
    LOOP
      INSERT INTO public.notifications (
        tenant_id, property_id, recipient_user_id, event_type, channel,
        template_key, payload, status, sent_at, delivered_at, idempotency_key
      ) VALUES (
        p_tenant_id, p_property_id, v_recipient, p_event, 'IN_APP',
        lower(p_event),
        p_payload || jsonb_build_object('title', p_staff_title, 'body', p_staff_body),
        'DELIVERED', now(), now(), p_key || ':' || v_recipient
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
    END LOOP;

    IF p_student_profile_id IS NOT NULL AND p_student_title IS NOT NULL THEN
      INSERT INTO public.notifications (
        tenant_id, property_id, recipient_user_id, event_type, channel,
        template_key, payload, status, sent_at, delivered_at, idempotency_key
      ) VALUES (
        p_tenant_id, p_property_id, p_student_profile_id, p_event, 'IN_APP',
        lower(p_event) || '_student',
        p_payload || jsonb_build_object('title', p_student_title, 'body', p_student_body),
        'DELIVERED', now(), now(), p_key || ':student'
      ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_move_out_event % failed for key %: %', p_event, p_key, SQLERRM;
  END;
END $function$;

-- Changes vs live: revoked_at / suspended filter; exception-safe; refund_id + student_id (+ audience) on
-- every row so web and mobile can open the refund (contract 1.1).
CREATE OR REPLACE FUNCTION public.fn_notify_refund_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_recipient uuid;
  v_event text;
  v_title text;
  v_body text;
  v_template text;
  v_student_name text;
  v_initiator_audience text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  BEGIN
    -- Entry into PENDING_VERIFICATION (either at insert, or if ever reached via update): every active
    -- Warden with the verification permission.
    IF NEW.status = 'PENDING_VERIFICATION' THEN
      SELECT full_name INTO v_student_name FROM public.students WHERE id = NEW.student_id;
      FOR v_recipient IN
        SELECT DISTINCT ra.user_id FROM public.role_assignments ra
        WHERE ra.tenant_id = NEW.tenant_id AND ra.role = 'WARDEN' AND ra.is_active = true
          AND ra.revoked_at IS NULL
          AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
          AND public.fn_profile_is_reachable(ra.user_id)
          AND public.can_verify_refunds(ra.user_id, NEW.tenant_id, NEW.property_id)
      LOOP
        INSERT INTO public.notifications (
          tenant_id, property_id, recipient_user_id, event_type, channel,
          template_key, payload, status, sent_at, delivered_at, idempotency_key
        ) VALUES (
          NEW.tenant_id, NEW.property_id, v_recipient, 'REFUND_PENDING_VERIFICATION', 'IN_APP',
          'refund_pending_verification',
          jsonb_build_object(
            'title', 'Refund needs deposit clearance',
            'body', coalesce(v_student_name, 'A student') || ' · ' || NEW.refund_number,
            'refund_number', NEW.refund_number,
            'refund_id', NEW.id,
            'student_id', NEW.student_id,
            'student_name', v_student_name,
            'audience', 'WARDEN'),
          'DELIVERED', now(), now(),
          'refund_pending_verification:' || NEW.id || ':' || v_recipient
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      END LOOP;
      RETURN NEW;
    END IF;

    -- Entry into PENDING_APPROVAL (either straight from insert, or after verification): every active
    -- Hostel Admin of the property. Payload carries refund_id, student name and amount.
    IF NEW.status = 'PENDING_APPROVAL' THEN
      SELECT full_name INTO v_student_name FROM public.students WHERE id = NEW.student_id;
      v_body := COALESCE(v_student_name, 'Unknown student') || ' — ' || NEW.currency || ' '
        || to_char(NEW.amount_paise / 100.0, 'FM999999999990.00');
      FOR v_recipient IN
        SELECT DISTINCT ra.user_id FROM public.role_assignments ra
        WHERE ra.tenant_id = NEW.tenant_id AND ra.role = 'HOSTEL_ADMIN' AND ra.is_active = true
          AND ra.revoked_at IS NULL
          AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
          AND public.fn_profile_is_reachable(ra.user_id)
      LOOP
        INSERT INTO public.notifications (
          tenant_id, property_id, recipient_user_id, event_type, channel,
          template_key, payload, status, sent_at, delivered_at, idempotency_key
        ) VALUES (
          NEW.tenant_id, NEW.property_id, v_recipient, 'REFUND_PENDING_APPROVAL', 'IN_APP',
          'refund_pending_approval',
          jsonb_build_object(
            'title', 'Refund needs approval',
            'body', v_body,
            'refund_id', NEW.id,
            'refund_number', NEW.refund_number,
            'student_id', NEW.student_id,
            'student_name', v_student_name,
            'amount_paise', NEW.amount_paise,
            'currency', NEW.currency,
            'audience', 'ADMIN'
          ),
          'DELIVERED', now(), now(),
          'refund_pending_approval:' || NEW.id || ':' || v_recipient
        ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
      END LOOP;
      RETURN NEW;
    END IF;

    -- Everything else is a decision / outcome the initiator should hear about.
    v_recipient := NEW.initiated_by;
    v_event := CASE NEW.status
      WHEN 'REJECTED' THEN 'REFUND_REJECTED'
      WHEN 'APPROVED' THEN 'REFUND_APPROVED'
      WHEN 'COMPLETED' THEN 'REFUND_COMPLETED'
      WHEN 'FAILED' THEN 'REFUND_FAILED'
      ELSE NULL
    END;
    IF v_event IS NULL OR v_recipient IS NULL THEN RETURN NEW; END IF;

    v_title := CASE NEW.status
      WHEN 'REJECTED' THEN 'Refund rejected'
      WHEN 'APPROVED' THEN 'Refund approved'
      WHEN 'COMPLETED' THEN 'Refund completed'
      WHEN 'FAILED' THEN 'Refund failed'
    END;
    v_template := 'refund_' || lower(NEW.status);
    -- The initiator is the student themself (mobile / web student request) or a staff member. Staff rows
    -- carry the portal that owns the refund for them (web bell / mobile push pick the page from it):
    -- ADMIN (Approvals / Revenue), ACCOUNTANT (Refunds), WARDEN (Refunds); the role is the one the
    -- initiator holds for this refund's property now (active, unrevoked), Hostel Admin first.
    v_initiator_audience := CASE
      WHEN EXISTS (SELECT 1 FROM public.students s WHERE s.id = NEW.student_id AND s.profile_id = v_recipient)
        THEN 'STUDENT'
      ELSE (
        SELECT CASE ra.role
                 WHEN 'HOSTEL_ADMIN'::app_role THEN 'ADMIN'
                 WHEN 'ACCOUNTANT'::app_role THEN 'ACCOUNTANT'
                 WHEN 'WARDEN'::app_role THEN 'WARDEN'
               END
          FROM public.role_assignments ra
         WHERE ra.user_id = v_recipient AND ra.tenant_id = NEW.tenant_id
           AND ra.role IN ('HOSTEL_ADMIN'::app_role, 'ACCOUNTANT'::app_role, 'WARDEN'::app_role)
           AND ra.is_active = true AND ra.revoked_at IS NULL
           AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
         ORDER BY CASE ra.role WHEN 'HOSTEL_ADMIN'::app_role THEN 0
                               WHEN 'ACCOUNTANT'::app_role THEN 1 ELSE 2 END
         LIMIT 1)
    END;

    INSERT INTO public.notifications (
      tenant_id, property_id, recipient_user_id, event_type, channel,
      template_key, payload, status, sent_at, delivered_at, idempotency_key
    ) VALUES (
      NEW.tenant_id, NEW.property_id, v_recipient, v_event, 'IN_APP',
      v_template,
      jsonb_strip_nulls(jsonb_build_object(
        'title', v_title, 'refund_number', NEW.refund_number,
        'body', NEW.refund_number || ' · ' || NEW.currency || ' '
                || to_char(NEW.amount_paise / 100.0, 'FM999999999990.00'),
        'reason', COALESCE(NEW.decision_reason, NEW.failure_reason),
        'refund_id', NEW.id,
        'student_id', NEW.student_id,
        'amount_paise', NEW.amount_paise,
        'audience', v_initiator_audience
      )),
      'DELIVERED', now(), now(),
      'refund_status:' || NEW.id || ':' || NEW.status
    ) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_refund_status_change failed for refund %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

-- Changes vs live: revoked / suspended wardens and wardens whose `complaints` permission is switched off
-- are never auto-assigned (the web Assign list already hides them).
CREATE OR REPLACE FUNCTION public.fn_complaint_auto_assign()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE v_uid uuid;
BEGIN
  IF NEW.assigned_to IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.block_id IS NOT NULL THEN
    SELECT ra.user_id INTO v_uid FROM public.role_assignments ra
    WHERE ra.tenant_id = NEW.tenant_id AND ra.role = 'WARDEN' AND ra.is_active = true
      AND ra.revoked_at IS NULL
      AND ra.property_id = NEW.property_id AND ra.block_id = NEW.block_id
      AND (ra.permissions ->> 'complaints') IS DISTINCT FROM 'false'
      AND public.fn_profile_is_reachable(ra.user_id)
    ORDER BY ra.granted_at DESC LIMIT 1;
  END IF;
  IF v_uid IS NULL THEN
    SELECT ra.user_id INTO v_uid FROM public.role_assignments ra
    WHERE ra.tenant_id = NEW.tenant_id AND ra.role = 'WARDEN' AND ra.is_active = true
      AND ra.revoked_at IS NULL
      AND ra.property_id = NEW.property_id AND ra.block_id IS NULL
      AND (ra.permissions ->> 'complaints') IS DISTINCT FROM 'false'
      AND public.fn_profile_is_reachable(ra.user_id)
    ORDER BY ra.granted_at DESC LIMIT 1;
  END IF;
  IF v_uid IS NOT NULL THEN
    NEW.assigned_to := v_uid; NEW.assigned_at := now(); NEW.status := 'ASSIGNED';
  END IF;
  RETURN NEW;
END $function$;

-- Change vs live: a revoked assignment is not a valid assignee.
CREATE OR REPLACE FUNCTION public.fn_complaint_validate_assignee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.assigned_to IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to THEN
    -- Unchanged assignee: an existing complaint stays editable after its warden leaves.
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.role_assignments
    WHERE user_id = NEW.assigned_to AND tenant_id = NEW.tenant_id AND is_active = true
      AND revoked_at IS NULL
      AND role IN ('WARDEN'::app_role, 'HOSTEL_ADMIN'::app_role)
      AND (property_id IS NULL OR property_id = NEW.property_id)
      AND (block_id IS NULL OR NEW.block_id IS NULL OR block_id = NEW.block_id)
  ) THEN
    RAISE EXCEPTION 'assigned_to % is not an active WARDEN/HOSTEL_ADMIN for tenant % property %',
      NEW.assigned_to, NEW.tenant_id, NEW.property_id
      USING ERRCODE = '23514', HINT = 'COMPLAINT_ASSIGNEE_INVALID';
  END IF;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION public.fn_notify_admins_complaint_created() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_admins_complaint_resolved() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_complaint_message() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_refund_status_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_complaint_auto_assign() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_complaint_validate_assignee() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_leave_event(uuid, uuid, uuid, uuid, text, text, text, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_move_out_event(uuid, uuid, uuid, uuid, text, text, text, text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_notify_leave_event(uuid, uuid, uuid, uuid, text, text, text, text, text, text, jsonb)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_notify_move_out_event(uuid, uuid, uuid, uuid, text, text, text, text, text, text, jsonb)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Staff directory (names for assignment lists and "assigned to" labels)
-- ---------------------------------------------------------------------------
-- profiles is self-only under RLS, so neither app could show another staff member's name. This returns
-- ONLY what a label needs: user id, display name, role, block scope, employee id and whether the person
-- takes complaints. No phone, email or address.
--   * caller: Super Admin, a Hostel Admin of the property (is_hostel_admin), or a WARDEN / ACCOUNTANT with
--     an active, unrevoked assignment covering the property. Anyone else: 42501 STAFF_DIRECTORY_FORBIDDEN.
--   * rows: every active, unrevoked WARDEN / HOSTEL_ADMIN / ACCOUNTANT assignment covering the property
--     (property NULL = tenant-wide) of a person who is not suspended (is_current = true), one row per
--     assignment (a warden of two blocks has two rows);
--   * plus, for p_user_ids (e.g. the assignees on screen), people who held such an assignment in this
--     tenant before (revoked / inactive): one row each with is_current = false, so an old complaint
--     still shows who handled it.
--   * name: profiles.full_name, else the property's staff roster name, else NULL (the apps fall back to
--     "Warden {employee_id}" / "Warden N").
CREATE OR REPLACE FUNCTION public.fn_property_staff_directory(
  p_property_id uuid,
  p_user_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  role text,
  block_id uuid,
  employee_id text,
  handles_complaints boolean,
  is_current boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p
   WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Property not found' USING ERRCODE = 'P0002', HINT = 'PROPERTY_NOT_FOUND';
  END IF;
  IF NOT (
    public.is_super_admin(v_uid)
    OR public.is_hostel_admin(v_uid, v_tenant, p_property_id)
    OR EXISTS (
      SELECT 1 FROM public.role_assignments ra
       WHERE ra.user_id = v_uid AND ra.tenant_id = v_tenant
         AND ra.role IN ('WARDEN'::app_role, 'ACCOUNTANT'::app_role)
         AND ra.is_active = true AND ra.revoked_at IS NULL
         AND (ra.property_id IS NULL OR ra.property_id = p_property_id))
  ) THEN
    RAISE EXCEPTION 'You cannot see the staff of this property' USING ERRCODE = '42501',
      HINT = 'STAFF_DIRECTORY_FORBIDDEN';
  END IF;

  RETURN QUERY
  WITH cur AS (
    SELECT ra.user_id, ra.role::text AS role, ra.block_id, ra.employee_id,
           (ra.role = 'HOSTEL_ADMIN'::app_role
            OR (ra.role = 'WARDEN'::app_role AND (ra.permissions ->> 'complaints') IS DISTINCT FROM 'false'))
             AS handles_complaints
      FROM public.role_assignments ra
     WHERE ra.tenant_id = v_tenant
       AND ra.role IN ('WARDEN'::app_role, 'HOSTEL_ADMIN'::app_role, 'ACCOUNTANT'::app_role)
       AND ra.is_active = true AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = p_property_id)
       AND public.fn_profile_is_reachable(ra.user_id)
  ),
  former AS (
    SELECT DISTINCT ON (ra.user_id) ra.user_id, ra.role::text AS role, ra.block_id, ra.employee_id
      FROM public.role_assignments ra
     WHERE p_user_ids IS NOT NULL
       AND ra.user_id = ANY (p_user_ids)
       AND ra.tenant_id = v_tenant
       AND ra.role IN ('WARDEN'::app_role, 'HOSTEL_ADMIN'::app_role, 'ACCOUNTANT'::app_role)
       AND (ra.property_id IS NULL OR ra.property_id = p_property_id)
       AND NOT EXISTS (SELECT 1 FROM cur WHERE cur.user_id = ra.user_id)
     ORDER BY ra.user_id, ra.granted_at DESC
  ),
  all_rows AS (
    SELECT c.user_id, c.role, c.block_id, c.employee_id, c.handles_complaints, true AS is_current FROM cur c
    UNION ALL
    SELECT f.user_id, f.role, f.block_id, f.employee_id, false, false FROM former f
  )
  SELECT a.user_id,
         coalesce(nullif(btrim(pr.full_name), ''),
                  (SELECT nullif(btrim(ps.full_name), '') FROM public.property_staff ps
                    WHERE ps.user_id = a.user_id AND ps.property_id = p_property_id AND ps.deleted_at IS NULL
                    ORDER BY ps.created_at DESC LIMIT 1)) AS full_name,
         a.role, a.block_id, a.employee_id, a.handles_complaints, a.is_current
    FROM all_rows a
   -- (columns are qualified throughout: the RETURNS TABLE names are also PL/pgSQL variables)
    LEFT JOIN public.profiles pr ON pr.id = a.user_id
   ORDER BY a.is_current DESC, a.role, 2 NULLS LAST, a.user_id;
END $$;

REVOKE ALL ON FUNCTION public.fn_property_staff_directory(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_property_staff_directory(uuid, uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Complaint status audit trail
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_audit_complaint_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  BEGIN
    INSERT INTO public.audit_logs (
      tenant_id, property_id, actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
    VALUES (
      NEW.tenant_id, NEW.property_id, v_actor, 'COMPLAINT_STATUS_CHANGED', 'complaints', NEW.id,
      jsonb_build_object('status', OLD.status, 'assigned_to', OLD.assigned_to,
                         'resolution_summary', OLD.resolution_summary),
      jsonb_build_object('status', NEW.status, 'assigned_to', NEW.assigned_to,
                         'resolution_summary', NEW.resolution_summary, 'resolved_by', NEW.resolved_by),
      jsonb_build_object('complaint_number', NEW.complaint_number,
                         'source', CASE WHEN v_actor IS NULL THEN 'system' ELSE 'user' END));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_audit_complaint_status_change failed for complaint %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_audit_complaint_status_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_complaints_audit_status ON public.complaints;
CREATE TRIGGER trg_complaints_audit_status
  AFTER UPDATE OF status ON public.complaints
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.fn_audit_complaint_status_change();

-- ---------------------------------------------------------------------------
-- 4. Refund request idempotency
-- ---------------------------------------------------------------------------
ALTER TABLE public.refunds ADD COLUMN IF NOT EXISTS client_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_refunds_tenant_client_request
  ON public.refunds (tenant_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

COMMENT ON COLUMN public.refunds.client_request_id IS
  'Idempotency key of the request that created this refund (one UUID per user intent; mobile student '
  'request). A replay fails with 23505 / HINT REFUND_IDEMPOTENT_REPLAY and DETAIL = the existing refund id.';

-- BEFORE INSERT triggers fire in name order: 'trg_refund_00_…' runs before trg_refund_0_guard_ownership
-- and the balance guard, so a lost-response retry is reported as a replay, never as "exceeds the
-- refundable balance" (the first insert already holds that balance).
CREATE OR REPLACE FUNCTION public.fn_refunds_idempotent_replay()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing record;
BEGIN
  IF NEW.client_request_id IS NULL THEN RETURN NEW; END IF;
  -- Serialise concurrent retries of the same key.
  PERFORM pg_advisory_xact_lock(hashtextextended('refund-request:' || NEW.client_request_id::text, 0));
  SELECT r.id, r.initiated_by, r.payment_id, r.amount_paise INTO v_existing
    FROM public.refunds r
   WHERE r.tenant_id = NEW.tenant_id AND r.client_request_id = NEW.client_request_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF v_existing.initiated_by IS DISTINCT FROM NEW.initiated_by
     OR v_existing.payment_id IS DISTINCT FROM NEW.payment_id
     OR v_existing.amount_paise IS DISTINCT FROM NEW.amount_paise THEN
    RAISE EXCEPTION 'This request key was already used for a different refund'
      USING ERRCODE = '22023', HINT = 'IDEMPOTENCY_KEY_REUSED';
  END IF;
  RAISE EXCEPTION 'This refund request was already received'
    USING ERRCODE = '23505', HINT = 'REFUND_IDEMPOTENT_REPLAY', DETAIL = v_existing.id::text;
END $$;

REVOKE ALL ON FUNCTION public.fn_refunds_idempotent_replay() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_refund_00_idempotent_replay ON public.refunds;
CREATE TRIGGER trg_refund_00_idempotent_replay
  BEFORE INSERT ON public.refunds
  FOR EACH ROW
  WHEN (NEW.client_request_id IS NOT NULL)
  EXECUTE FUNCTION public.fn_refunds_idempotent_replay();

-- ---------------------------------------------------------------------------
-- 5. PAYMENT_RECEIVED (student + guardians who may see the child's fees)
-- ---------------------------------------------------------------------------
-- Fires once per payment when it becomes CAPTURED (insert as CAPTURED, or an update into CAPTURED).
-- Recipients:
--   * the student's own login (students.profile_id), when the student row is live and the profile is not
--     suspended (audience STUDENT);
--   * every guardian with a live link (unlinked_at IS NULL), portal access on the link AND the account
--     (portal_access_enabled on both), not deleted, with a login, and a finance flag on the link
--     (can_view_finance OR can_pay_fees), audience PARENT.
-- Payload (contract 1.1): title, body, payment_id, invoice_id, student_id, payment_number, amount_paise,
-- currency, mode, audience, simulated (true only for the D11 simulation provider).
-- Idempotency: 'payment_received:{payment_id}:{recipient}', so a replayed webhook never repeats it.
CREATE OR REPLACE FUNCTION public.fn_notify_payment_received()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student record;
  v_invoice text;
  v_amount text;
  v_title text;
  v_body text;
  v_base jsonb;
  r record;
BEGIN
  BEGIN
    SELECT s.id, s.profile_id, s.full_name, s.deleted_at INTO v_student
      FROM public.students s WHERE s.id = NEW.student_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT i.invoice_number INTO v_invoice FROM public.invoices i WHERE i.id = NEW.invoice_id;

    v_amount := '₹' || to_char(NEW.amount_paise / 100.0, 'FM99,99,99,99,990.00');
    v_title := CASE WHEN NEW.provider = 'simulated' THEN 'Test payment recorded' ELSE 'Payment received' END;
    v_body := v_amount
              || CASE WHEN v_invoice IS NOT NULL THEN ' for invoice ' || v_invoice ELSE '' END
              || CASE WHEN nullif(NEW.payment_number, '') IS NOT NULL THEN ' · Receipt ' || NEW.payment_number ELSE '' END;
    v_base := jsonb_strip_nulls(jsonb_build_object(
      'title', v_title,
      'payment_id', NEW.id,
      'invoice_id', NEW.invoice_id,
      'invoice_number', v_invoice,
      'student_id', NEW.student_id,
      'payment_number', nullif(NEW.payment_number, ''),
      'amount_paise', NEW.amount_paise,
      'currency', NEW.currency,
      'mode', NEW.mode,
      'simulated', CASE WHEN NEW.provider = 'simulated' THEN true END));

    IF v_student.profile_id IS NOT NULL AND v_student.deleted_at IS NULL
       AND public.fn_profile_is_reachable(v_student.profile_id) THEN
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, v_student.profile_id,
        'PAYMENT_RECEIVED', 'payment_received_student',
        v_base || jsonb_build_object('body', v_body, 'audience', 'STUDENT'),
        'payment_received:' || NEW.id::text || ':' || v_student.profile_id::text);
    END IF;

    FOR r IN
      SELECT DISTINCT g.profile_id
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = NEW.student_id
         AND sg.tenant_id = NEW.tenant_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND (sg.can_view_finance IS TRUE OR sg.can_pay_fees IS TRUE)
         AND g.tenant_id = NEW.tenant_id
         AND g.deleted_at IS NULL
         AND g.portal_access_enabled IS TRUE
         AND g.profile_id IS NOT NULL
         AND g.profile_id IS DISTINCT FROM v_student.profile_id
         AND public.fn_profile_is_reachable(g.profile_id)
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, r.profile_id,
        'PAYMENT_RECEIVED', 'payment_received_parent',
        v_base || jsonb_build_object(
          'body', coalesce(v_student.full_name, 'Your child') || ' · ' || v_body,
          'student_name', v_student.full_name,
          'audience', 'PARENT'),
        'payment_received:' || NEW.id::text || ':' || r.profile_id::text);
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_payment_received failed for payment %: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.fn_notify_payment_received() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payments_notify_received_ins ON public.payments;
CREATE TRIGGER trg_payments_notify_received_ins
  AFTER INSERT ON public.payments
  FOR EACH ROW
  WHEN (NEW.status = 'CAPTURED')
  EXECUTE FUNCTION public.fn_notify_payment_received();

DROP TRIGGER IF EXISTS trg_payments_notify_received_upd ON public.payments;
CREATE TRIGGER trg_payments_notify_received_upd
  AFTER UPDATE OF status ON public.payments
  FOR EACH ROW
  WHEN (NEW.status = 'CAPTURED' AND OLD.status IS DISTINCT FROM 'CAPTURED')
  EXECUTE FUNCTION public.fn_notify_payment_received();

-- ---------------------------------------------------------------------------
-- 6. Plan (subscription) expiry -> Hostel Admins
-- ---------------------------------------------------------------------------
-- Web rule (src/lib/subscription-expiry.ts): end date = trial_ends_at for TRIAL, else current_period_end;
-- whole IST calendar days from today; ENDED once the instant has passed, ENDS_TODAY on the last day,
-- ENDING_SOON within 7 days; CANCELLED never flagged. Only the tenant's latest subscription counts.
-- One notification per (subscription, end date, state, admin): a renewal moves the end date and starts
-- over. ENDED is only announced within 14 days of the end, so turning this on never floods old tenants.
-- Bounded: 500 tenants per run (daily; a backlog drains over the following days).
CREATE OR REPLACE FUNCTION public.fn_scan_subscription_expiry()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_admin uuid;
  v_state text;
  v_days integer;
  v_title text;
  v_body text;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_tenants integer := 0;
  v_sent integer := 0;
BEGIN
  FOR r IN
    SELECT s.id, s.tenant_id, s.status, pl.name AS plan_name,
           CASE WHEN s.status = 'TRIAL' THEN s.trial_ends_at ELSE s.current_period_end END AS ends_at
      FROM (
        SELECT DISTINCT ON (x.tenant_id) x.*
          FROM public.subscriptions x
         ORDER BY x.tenant_id, x.created_at DESC
      ) s
      JOIN public.tenants t ON t.id = s.tenant_id AND t.status IS DISTINCT FROM 'CANCELLED'
      LEFT JOIN public.plans pl ON pl.id = s.plan_id
     WHERE s.status <> 'CANCELLED'
       AND (CASE WHEN s.status = 'TRIAL' THEN s.trial_ends_at ELSE s.current_period_end END)
             BETWEEN now() - interval '14 days' AND now() + interval '8 days'
     ORDER BY 5
     LIMIT 500
  LOOP
    BEGIN
      v_days := ((r.ends_at AT TIME ZONE 'Asia/Kolkata')::date - v_today);
      IF r.ends_at <= now() THEN
        v_state := 'ENDED';
      ELSIF v_days <= 0 THEN
        v_state := 'ENDS_TODAY';
      ELSIF v_days <= 7 THEN
        v_state := 'ENDING_SOON';
      ELSE
        CONTINUE;
      END IF;
      v_tenants := v_tenants + 1;

      v_title := CASE v_state
        WHEN 'ENDED' THEN CASE WHEN r.status = 'TRIAL' THEN 'Your free trial has ended' ELSE 'Your Hostylia plan has ended' END
        WHEN 'ENDS_TODAY' THEN CASE WHEN r.status = 'TRIAL' THEN 'Your free trial ends today' ELSE 'Your Hostylia plan ends today' END
        ELSE CASE WHEN r.status = 'TRIAL' THEN 'Your free trial ends soon' ELSE 'Your Hostylia plan ends soon' END
      END;
      v_body := coalesce(r.plan_name || ' · ', '')
                || CASE v_state
                     WHEN 'ENDED' THEN 'Ended on ' || to_char(r.ends_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')
                     WHEN 'ENDS_TODAY' THEN 'Ends today'
                     ELSE 'Ends on ' || to_char(r.ends_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')
                          || ' (' || v_days || CASE WHEN v_days = 1 THEN ' day' ELSE ' days' END || ' left)'
                   END
                || '. Renew from Settings > Billing on the web to keep your hostel running.';

      FOR v_admin IN
        SELECT DISTINCT ra.user_id FROM public.role_assignments ra
         WHERE ra.tenant_id = r.tenant_id
           AND ra.role = 'HOSTEL_ADMIN'::app_role
           AND ra.is_active = true AND ra.revoked_at IS NULL
           AND ra.user_id IS NOT NULL
           AND public.fn_profile_is_reachable(ra.user_id)
      LOOP
        IF public.fn_enqueue_in_app_notification(
             r.tenant_id, NULL, v_admin,
             CASE WHEN v_state = 'ENDED' THEN 'SUBSCRIPTION_EXPIRED' ELSE 'SUBSCRIPTION_EXPIRING' END,
             'subscription_expiry_admin',
             jsonb_build_object(
               'title', v_title,
               'body', v_body,
               'subscription_id', r.id,
               'state', v_state,
               'ends_at', r.ends_at,
               'days_left', GREATEST(v_days, 0),
               'subscription_status', r.status,
               'plan_name', r.plan_name,
               'audience', 'ADMIN'),
             'subscription_expiry:' || r.id::text || ':' || to_char(r.ends_at, 'YYYYMMDD') || ':'
               || v_state || ':' || v_admin::text
           ) IS NOT NULL THEN
          v_sent := v_sent + 1;
        END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_scan_subscription_expiry failed for subscription %: %', r.id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('tenants', v_tenants, 'notified', v_sent);
END $$;

REVOKE ALL ON FUNCTION public.fn_scan_subscription_expiry() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_scan_subscription_expiry() TO service_role;

-- Daily at 03:30 UTC = 09:00 IST (same pattern as fee-reminders-daily).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'subscription-expiry-scan') THEN
    PERFORM cron.unschedule('subscription-expiry-scan');
  END IF;
  PERFORM cron.schedule('subscription-expiry-scan', '30 3 * * *',
                        $cmd$SELECT public.fn_scan_subscription_expiry();$cmd$);
END $$;

-- ---------------------------------------------------------------------------
-- 7. D-TAKEOVER: guardian link reviews
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.guardian_link_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  guardian_id uuid NOT NULL REFERENCES public.guardians(id) ON DELETE CASCADE,
  linked_profile_id uuid NOT NULL,
  claimant_user_id uuid NOT NULL,
  claimant_phone text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN'
    CONSTRAINT guardian_link_reviews_status_check CHECK (status IN ('OPEN', 'RELINKED', 'DISMISSED')),
  attempts integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  resolved_by uuid,
  resolved_at timestamptz,
  resolution_note text
    CONSTRAINT guardian_link_reviews_note_length CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 500),
  CONSTRAINT guardian_link_reviews_resolved_shape CHECK (
    (status = 'OPEN' AND resolved_at IS NULL) OR (status <> 'OPEN' AND resolved_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_guardian_link_reviews_open
  ON public.guardian_link_reviews (guardian_id, claimant_user_id) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS idx_guardian_link_reviews_tenant_open
  ON public.guardian_link_reviews (tenant_id, created_at DESC) WHERE status = 'OPEN';

COMMENT ON TABLE public.guardian_link_reviews IS
  'D-TAKEOVER: a verified phone login matched a guardian record that is already linked to another '
  'account. The record is never re-linked silently; a Hostel Admin decides (fn_resolve_guardian_link_review).';

ALTER TABLE public.guardian_link_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guardian_link_reviews FORCE ROW LEVEL SECURITY;

-- Who answers for a guardian record: a Hostel Admin of the tenant (active, unrevoked assignment, profile not
-- SUSPENDED / DISABLED) who is either tenant-wide (property_id NULL) or scoped to a property where one of
-- the guardian's LIVE children lives (student_guardians.unlinked_at IS NULL, student not deleted). The same
-- rule decides who is told about a review (fn_open_guardian_link_review), who can read it (policy below),
-- who can decide it (fn_resolve_guardian_link_review) and who may unlink a guardian login
-- (fn_guardians_guard_self_update, 20261208092300). Derived from the live links on every check, so a child
-- moving property moves the review with it. A guardian with no live child is answered for by tenant-wide
-- admins only. Internal (any user id); clients use fn_i_answer_for_guardian.
CREATE OR REPLACE FUNCTION public.fn_admin_answers_for_guardian(p_user_id uuid, p_tenant_id uuid, p_guardian_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS NOT NULL
     AND public.fn_profile_is_reachable(p_user_id)
     AND EXISTS (
       SELECT 1 FROM public.role_assignments ra
        WHERE ra.user_id = p_user_id AND ra.tenant_id = p_tenant_id
          AND ra.role = 'HOSTEL_ADMIN'::app_role
          AND ra.is_active = true AND ra.revoked_at IS NULL
          AND (ra.property_id IS NULL OR EXISTS (
                SELECT 1 FROM public.student_guardians sg
                  JOIN public.students s ON s.id = sg.student_id AND s.deleted_at IS NULL
                 WHERE sg.guardian_id = p_guardian_id AND sg.tenant_id = p_tenant_id
                   AND sg.unlinked_at IS NULL
                   AND s.property_id = ra.property_id)))
$$;

REVOKE ALL ON FUNCTION public.fn_admin_answers_for_guardian(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_admin_answers_for_guardian(uuid, uuid, uuid) TO service_role;

-- The caller's own answer (auth.uid()), for RLS policies.
CREATE OR REPLACE FUNCTION public.fn_i_answer_for_guardian(p_tenant_id uuid, p_guardian_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.fn_admin_answers_for_guardian(auth.uid(), p_tenant_id, p_guardian_id)
$$;

REVOKE ALL ON FUNCTION public.fn_i_answer_for_guardian(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_i_answer_for_guardian(uuid, uuid) TO authenticated, service_role;

-- Read: Super Admin, or a Hostel Admin who answers for the guardian (tenant-wide, or scoped to a property of
-- one of the guardian's live children). An admin of another property never sees the claimant's phone.
-- No client INSERT / UPDATE / DELETE: rows are written by fn_post_login_link and
-- fn_resolve_guardian_link_review.
DROP POLICY IF EXISTS guardian_link_reviews_admin_read ON public.guardian_link_reviews;
CREATE POLICY guardian_link_reviews_admin_read ON public.guardian_link_reviews
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR public.fn_i_answer_for_guardian(tenant_id, guardian_id)
  );

REVOKE ALL ON public.guardian_link_reviews FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.guardian_link_reviews FROM authenticated;
GRANT SELECT ON public.guardian_link_reviews TO authenticated;
GRANT ALL ON public.guardian_link_reviews TO service_role;

-- Opens (or refreshes) the review for one conflicting guardian record. Internal; called only by
-- fn_post_login_link inside its per-user advisory lock. Returns true when a NEW review was opened.
--   * An OPEN review for (guardian, claimant) is refreshed (attempts, last_seen_at), never duplicated.
--   * A DISMISSED review for (guardian, claimant) against the SAME linked login is the admin's standing
--     decision: it is refreshed the same way and nothing new is opened, audited or notified, so a claimant
--     who keeps opening the app (mobile runs post-login-link on every cold start) cannot re-raise it.
--     Only a change of the linked login (the record was re-linked or unlinked and linked again) opens a
--     new review, because the admin's decision was about the previous owner.
--   * Recipients: the admins who answer for the guardian (fn_admin_answers_for_guardian), each told about
--     a child at a property they cover.
CREATE OR REPLACE FUNCTION public.fn_open_guardian_link_review(
  p_guardian_id uuid,
  p_claimant uuid,
  p_phone text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g record;
  v_review uuid;
  v_child record;
  v_admin uuid;
BEGIN
  SELECT gu.id, gu.tenant_id, gu.profile_id, gu.full_name INTO g
    FROM public.guardians gu WHERE gu.id = p_guardian_id;
  IF NOT FOUND OR g.profile_id IS NULL OR g.profile_id = p_claimant THEN RETURN false; END IF;

  UPDATE public.guardian_link_reviews
     SET attempts = attempts + 1, last_seen_at = now()
   WHERE guardian_id = p_guardian_id AND claimant_user_id = p_claimant AND status = 'OPEN';
  IF FOUND THEN RETURN false; END IF;

  -- The admin already dismissed this claimant for this owner: keep that decision (no new review / alert).
  UPDATE public.guardian_link_reviews
     SET attempts = attempts + 1, last_seen_at = now()
   WHERE id = (SELECT r.id FROM public.guardian_link_reviews r
                WHERE r.guardian_id = p_guardian_id AND r.claimant_user_id = p_claimant
                  AND r.status = 'DISMISSED' AND r.linked_profile_id = g.profile_id
                ORDER BY r.resolved_at DESC NULLS LAST, r.created_at DESC
                LIMIT 1);
  IF FOUND THEN RETURN false; END IF;

  INSERT INTO public.guardian_link_reviews (tenant_id, guardian_id, linked_profile_id, claimant_user_id, claimant_phone)
  VALUES (g.tenant_id, g.id, g.profile_id, p_claimant, p_phone)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_review;
  IF v_review IS NULL THEN RETURN false; END IF;

  INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after_data, metadata)
  VALUES (g.tenant_id, p_claimant, 'GUARDIAN_LINK_CONFLICT', 'guardians', g.id,
          jsonb_build_object('review_id', v_review, 'linked_profile_id', g.profile_id,
                             'claimant_user_id', p_claimant),
          jsonb_build_object('matched_on', 'verified_phone', 'decision', 'not_relinked'));

  -- Every admin who answers for the guardian (same rule as the read policy and the resolve RPC), each with
  -- one live child at a property they cover (for the row's property and the deep link).
  FOR v_admin IN
    SELECT DISTINCT ra.user_id FROM public.role_assignments ra
     WHERE ra.tenant_id = g.tenant_id
       AND ra.role = 'HOSTEL_ADMIN'::app_role
       AND ra.user_id IS NOT NULL
       AND public.fn_admin_answers_for_guardian(ra.user_id, g.tenant_id, g.id)
  LOOP
    -- SELECT INTO sets every field to NULL when no row matches (tenant-wide admin, no live child).
    SELECT s.id, s.full_name, s.property_id INTO v_child
      FROM public.student_guardians sg
      JOIN public.students s ON s.id = sg.student_id AND s.deleted_at IS NULL
     WHERE sg.guardian_id = g.id AND sg.tenant_id = g.tenant_id AND sg.unlinked_at IS NULL
       AND EXISTS (SELECT 1 FROM public.role_assignments ra2
                    WHERE ra2.user_id = v_admin AND ra2.tenant_id = g.tenant_id
                      AND ra2.role = 'HOSTEL_ADMIN'::app_role
                      AND ra2.is_active = true AND ra2.revoked_at IS NULL
                      AND (ra2.property_id IS NULL OR ra2.property_id = s.property_id))
     ORDER BY s.full_name, s.id
     LIMIT 1;
    PERFORM public.fn_enqueue_in_app_notification(
      g.tenant_id, v_child.property_id, v_admin,
      'GUARDIAN_LINK_REVIEW', 'guardian_link_review_admin',
      jsonb_strip_nulls(jsonb_build_object(
        'title', 'Parent sign-in needs review',
        'body', coalesce(g.full_name, 'A parent') || ': someone signed in with this parent''s phone number, '
                || 'but the record is linked to another account. Review it on the web.',
        'review_id', v_review,
        'guardian_id', g.id,
        'guardian_name', g.full_name,
        'student_id', v_child.id,
        'student_name', v_child.full_name,
        'audience', 'ADMIN')),
      'guardian_link_review:' || v_review::text || ':' || v_admin::text);
  END LOOP;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.fn_open_guardian_link_review(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_open_guardian_link_review(uuid, uuid, text) TO service_role;

-- fn_post_login_link (B5, 20261208090600) with D-TAKEOVER: step b2 opens reviews for guardian records that
-- carry the verified phone but are linked to ANOTHER profile. Everything else is unchanged; the result
-- gains guardian_reviews_opened (new reviews this call) and guardian_review_pending (any OPEN review for
-- this user), so the apps can explain why access is still pending.
CREATE OR REPLACE FUNCTION public.fn_post_login_link(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_applicant        jsonb;
  v_phone            text;
  v_guardians_linked integer := 0;
  v_students_linked  integer := 0;
  v_reviews_opened   integer := 0;
  v_student_reason   text := NULL;
  v_candidates       integer;
  v_match            public.students%ROWTYPE;
  v_membership       text;
  v_now              timestamptz := now();
  v_row              record;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'A user id is required' USING ERRCODE = '22023', HINT = 'USER_ID_REQUIRED';
  END IF;

  -- One post-login link per user at a time (a second concurrent login waits, then sees the links).
  PERFORM pg_advisory_xact_lock(hashtextextended('post-login-link-user:' || p_user_id, 0));

  -- a. Public-form applicant. Must never break sign-in: swallow and report.
  BEGIN
    v_applicant := public.fn_link_public_applicant(p_user_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_post_login_link: fn_link_public_applicant failed for %: %', p_user_id, SQLERRM;
    v_applicant := jsonb_build_object('linked', false, 'reason', 'error');
  END;

  -- Verified phone only, read from auth.users (never from caller input).
  SELECT CASE WHEN u.phone_confirmed_at IS NOT NULL THEN public.normalize_phone(u.phone) END
    INTO v_phone
    FROM auth.users u
   WHERE u.id = p_user_id;

  IF v_phone IS NULL THEN
    RETURN jsonb_build_object(
      'applicant', coalesce(v_applicant, jsonb_build_object('linked', false, 'reason', 'no_user')),
      'guardians_linked', 0,
      'students_linked', 0,
      'student_link_reason', 'no_verified_phone',
      'guardian_reviews_opened', 0,
      'guardian_review_pending', EXISTS (
        SELECT 1 FROM public.guardian_link_reviews r WHERE r.claimant_user_id = p_user_id AND r.status = 'OPEN'));
  END IF;

  -- b. Guardian link (every tenant), web linkGuardianProfiles parity: only records with NO login yet.
  FOR v_row IN
    UPDATE public.guardians g
       SET profile_id = p_user_id, portal_access_enabled = true
     WHERE g.profile_id IS NULL
       AND g.deleted_at IS NULL
       AND public.normalize_phone(g.phone) = v_phone
    RETURNING g.id, g.tenant_id
  LOOP
    v_guardians_linked := v_guardians_linked + 1;
    INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (v_row.tenant_id, p_user_id, 'GUARDIAN_AUTO_LINKED', 'guardians', v_row.id,
            jsonb_build_object('matched_on', 'phone', 'profile_id', p_user_id));
  END LOOP;

  -- b2. D-TAKEOVER: a record with this verified phone that already belongs to ANOTHER login is never
  --     re-linked here. A Hostel Admin reviews it instead. Must never break sign-in.
  BEGIN
    FOR v_row IN
      SELECT g.id
        FROM public.guardians g
       WHERE g.profile_id IS NOT NULL
         AND g.profile_id <> p_user_id
         AND g.deleted_at IS NULL
         AND public.normalize_phone(g.phone) = v_phone
    LOOP
      IF public.fn_open_guardian_link_review(v_row.id, p_user_id, v_phone) THEN
        v_reviews_opened := v_reviews_opened + 1;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_post_login_link: guardian link review failed for %: %', p_user_id, SQLERRM;
  END;

  -- c. Student link, only for a user who is not a guardian (a number that belongs to a guardian is
  --    that guardian's login, not the login of a student row that lists the same number).
  IF EXISTS (SELECT 1 FROM public.guardians WHERE profile_id = p_user_id AND deleted_at IS NULL) THEN
    v_student_reason := 'guardian_account';
  ELSIF EXISTS (SELECT 1 FROM public.students WHERE profile_id = p_user_id AND deleted_at IS NULL) THEN
    v_student_reason := 'already_linked';
  ELSE
    SELECT count(*) INTO v_candidates
      FROM public.students s
     WHERE s.profile_id IS NULL
       AND s.deleted_at IS NULL
       AND public.normalize_phone(s.phone) = v_phone
       AND NOT (s.status = 'APPLICANT' AND coalesce(s.metadata->>'origin', '') = 'apply_form');

    IF v_candidates = 0 THEN
      v_student_reason := 'no_match';
    ELSIF v_candidates > 1 THEN
      v_student_reason := 'ambiguous';
    ELSE
      SELECT s.* INTO v_match
        FROM public.students s
       WHERE s.profile_id IS NULL
         AND s.deleted_at IS NULL
         AND public.normalize_phone(s.phone) = v_phone
         AND NOT (s.status = 'APPLICANT' AND coalesce(s.metadata->>'origin', '') = 'apply_form')
       FOR UPDATE;

      SELECT m.status INTO v_membership
        FROM public.tenant_memberships m
       WHERE m.user_id = p_user_id AND m.tenant_id = v_match.tenant_id;

      IF v_membership IN ('SUSPENDED', 'REVOKED') THEN
        v_student_reason := 'membership_blocked';
      ELSE
        BEGIN
          UPDATE public.students
             SET profile_id = p_user_id, portal_access_enabled = true
           WHERE id = v_match.id AND profile_id IS NULL;
          IF FOUND THEN
            v_students_linked := 1;
          ELSE
            v_student_reason := 'record_already_linked';
          END IF;
        EXCEPTION WHEN unique_violation THEN
          -- uniq_students_profile: linked elsewhere concurrently.
          v_student_reason := 'already_linked';
        END;

        IF v_students_linked = 1 THEN
          INSERT INTO public.tenant_memberships (tenant_id, user_id, status, joined_at)
          VALUES (v_match.tenant_id, p_user_id, 'ACTIVE', v_now)
          ON CONFLICT (tenant_id, user_id) DO UPDATE
            SET status = 'ACTIVE', joined_at = coalesce(public.tenant_memberships.joined_at, v_now)
            WHERE public.tenant_memberships.status = 'INVITED';

          IF NOT EXISTS (SELECT 1 FROM public.role_assignments r
                          WHERE r.user_id = p_user_id AND r.tenant_id = v_match.tenant_id
                            AND r.role = 'STUDENT' AND r.revoked_at IS NULL) THEN
            INSERT INTO public.role_assignments (tenant_id, user_id, role, property_id, is_active, granted_at)
            VALUES (v_match.tenant_id, p_user_id, 'STUDENT', v_match.property_id, true, v_now);
          END IF;

          INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id, after_data)
          VALUES (v_match.tenant_id, v_match.property_id, p_user_id, 'STUDENT_AUTO_LINKED', 'students', v_match.id,
                  jsonb_build_object('matched_on', 'phone', 'admission_number', v_match.admission_number,
                                     'status', v_match.status));
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'applicant', coalesce(v_applicant, jsonb_build_object('linked', false, 'reason', 'no_user')),
    'guardians_linked', v_guardians_linked,
    'students_linked', v_students_linked,
    'student_link_reason', v_student_reason,
    'guardian_reviews_opened', v_reviews_opened,
    'guardian_review_pending', EXISTS (
      SELECT 1 FROM public.guardian_link_reviews r WHERE r.claimant_user_id = p_user_id AND r.status = 'OPEN'));
END $$;

REVOKE ALL ON FUNCTION public.fn_post_login_link(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_login_link(uuid) TO service_role;

-- A Hostel Admin of the tenant decides an OPEN review.
--   RELINK:  the guardian record moves to the claimant's login (the claimant's phone must still be verified
--            and still match the record). The previous login loses this child at once (every parent read
--            policy follows guardians.profile_id). Portal access is switched on for the new login.
--   DISMISS: nothing changes; the claimant stays without access to this record.
-- Reason 3..500 chars (stored as resolution_note). Audited as GUARDIAN_RELINKED_AFTER_REVIEW /
-- GUARDIAN_LINK_REVIEW_DISMISSED. Other OPEN reviews of the same guardian are dismissed on RELINK.
CREATE OR REPLACE FUNCTION public.fn_resolve_guardian_link_review(
  p_review_id uuid,
  p_decision text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  rv public.guardian_link_reviews%ROWTYPE;
  g record;
  v_phone text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('RELINK', 'DISMISS') THEN
    RAISE EXCEPTION 'Decision must be RELINK or DISMISS' USING ERRCODE = '22023', HINT = 'REVIEW_DECISION_INVALID';
  END IF;
  IF char_length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Give a reason (at least 3 characters).' USING ERRCODE = '22023', HINT = 'REVIEW_REASON_REQUIRED';
  END IF;
  IF char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'The reason must be at most 500 characters.' USING ERRCODE = '22023', HINT = 'REVIEW_REASON_TOO_LONG';
  END IF;

  SELECT * INTO rv FROM public.guardian_link_reviews WHERE id = p_review_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Review not found' USING ERRCODE = 'P0002', HINT = 'REVIEW_NOT_FOUND';
  END IF;
  -- Same rule as the read policy: tenant-wide admins, or admins of a property where one of the guardian's
  -- live children lives. An admin of another property cannot hand this child's data to a new login.
  IF NOT (public.is_super_admin(v_uid)
          OR public.fn_admin_answers_for_guardian(v_uid, rv.tenant_id, rv.guardian_id)) THEN
    RAISE EXCEPTION 'Only a Hostel Admin of this child''s hostel can decide this'
      USING ERRCODE = '42501', HINT = 'REVIEW_FORBIDDEN';
  END IF;
  IF rv.status <> 'OPEN' THEN
    RAISE EXCEPTION 'This review was already decided' USING ERRCODE = '23514', HINT = 'REVIEW_NOT_OPEN';
  END IF;

  IF p_decision = 'DISMISS' THEN
    UPDATE public.guardian_link_reviews
       SET status = 'DISMISSED', resolved_by = v_uid, resolved_at = now(), resolution_note = v_reason
     WHERE id = rv.id;
    INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, after_data)
    VALUES (rv.tenant_id, v_uid, 'GUARDIAN_LINK_REVIEW_DISMISSED', 'guardians', rv.guardian_id,
            jsonb_build_object('review_id', rv.id, 'claimant_user_id', rv.claimant_user_id, 'reason', v_reason));
    RETURN jsonb_build_object('review_id', rv.id, 'status', 'DISMISSED');
  END IF;

  SELECT gu.id, gu.profile_id, gu.phone, gu.deleted_at, gu.portal_access_enabled INTO g
    FROM public.guardians gu WHERE gu.id = rv.guardian_id FOR UPDATE;
  IF NOT FOUND OR g.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This parent record no longer exists' USING ERRCODE = 'P0002', HINT = 'GUARDIAN_NOT_FOUND';
  END IF;
  SELECT CASE WHEN u.phone_confirmed_at IS NOT NULL THEN public.normalize_phone(u.phone) END INTO v_phone
    FROM auth.users u WHERE u.id = rv.claimant_user_id;
  IF v_phone IS NULL OR v_phone IS DISTINCT FROM public.normalize_phone(g.phone) THEN
    RAISE EXCEPTION 'The phone number no longer matches this parent record'
      USING ERRCODE = '23514', HINT = 'REVIEW_PHONE_MISMATCH';
  END IF;

  -- The only end-user path that may move guardians.profile_id: fn_guardians_guard_self_update
  -- (20261208092300) accepts it while this transaction-local flag is on AND this OPEN review names the new
  -- login. Switched off again straight after the write.
  PERFORM set_config('hostylia.guardian_relink_review', rv.id::text, true);
  UPDATE public.guardians SET profile_id = rv.claimant_user_id, portal_access_enabled = true WHERE id = g.id;
  PERFORM set_config('hostylia.guardian_relink_review', '', true);
  UPDATE public.guardian_link_reviews
     SET status = 'RELINKED', resolved_by = v_uid, resolved_at = now(), resolution_note = v_reason
   WHERE id = rv.id;
  UPDATE public.guardian_link_reviews
     SET status = 'DISMISSED', resolved_by = v_uid, resolved_at = now(),
         resolution_note = left('Closed: the record was re-linked to another sign-in. ' || v_reason, 500)
   WHERE guardian_id = g.id AND status = 'OPEN' AND id <> rv.id;

  INSERT INTO public.audit_logs (tenant_id, actor_user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (rv.tenant_id, v_uid, 'GUARDIAN_RELINKED_AFTER_REVIEW', 'guardians', g.id,
          jsonb_build_object('profile_id', g.profile_id, 'portal_access_enabled', g.portal_access_enabled),
          jsonb_build_object('profile_id', rv.claimant_user_id, 'portal_access_enabled', true,
                             'review_id', rv.id, 'reason', v_reason));
  RETURN jsonb_build_object('review_id', rv.id, 'status', 'RELINKED');
END $$;

REVOKE ALL ON FUNCTION public.fn_resolve_guardian_link_review(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_resolve_guardian_link_review(uuid, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Attendance day roster (server-side, paged)
-- ---------------------------------------------------------------------------
-- Same population and precedence as web getAttendanceDayRoster / mobile buildDayRows:
--   residents = ACTIVE, non-deleted students of the property; their stay = the ACTIVE bed-holding
--   allocation, else another bed-holding one; status = ON_LEAVE (approved leave covers the day) >
--   OUT_PASS (fn_students_on_out_pass) > the day's saved mark (DAILY preferred, else latest) > NOT_MARKED.
-- Visibility: a Hostel Admin of the property sees every row; anyone else only rows whose stay block they
-- may view attendance for (can_view_attendance with that block, NULL for no block). No view right at all:
-- 42501 ATTENDANCE_FORBIDDEN.
-- Filters: p_block_id (stay block), p_search (name / admission number), p_status (a day status).
-- counts = every day status over the block + search filtered set (before p_status); total = rows after
-- p_status; rows = one page (limit 1..500, default 200).
CREATE OR REPLACE FUNCTION public.fn_attendance_day_roster(
  p_property_id uuid,
  p_date date,
  p_block_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_status text DEFAULT NULL,
  p_limit integer DEFAULT 200,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_admin boolean;
  v_view_unassigned boolean;
  v_view_blocks uuid[];
  v_term text := nullif(btrim(coalesce(p_search, '')), '');
  v_limit integer := LEAST(GREATEST(coalesce(p_limit, 200), 1), 500);
  v_offset integer := GREATEST(coalesce(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'A date is required' USING ERRCODE = '22023', HINT = 'ATTENDANCE_DATE_REQUIRED';
  END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE', 'OUT_PASS', 'NOT_MARKED') THEN
    RAISE EXCEPTION 'Unknown status filter' USING ERRCODE = '22023', HINT = 'ATTENDANCE_STATUS_INVALID';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Property not found' USING ERRCODE = 'P0002', HINT = 'PROPERTY_NOT_FOUND';
  END IF;

  v_admin := public.is_super_admin(v_uid) OR public.is_hostel_admin(v_uid, v_tenant, p_property_id);
  IF NOT v_admin THEN
    v_view_unassigned := public.can_view_attendance(v_uid, v_tenant, p_property_id, NULL);
    SELECT coalesce(array_agg(b.id), ARRAY[]::uuid[]) INTO v_view_blocks
      FROM public.blocks b
     WHERE b.property_id = p_property_id AND b.deleted_at IS NULL
       AND public.can_view_attendance(v_uid, v_tenant, p_property_id, b.id);
    IF NOT v_view_unassigned AND cardinality(v_view_blocks) = 0 THEN
      RAISE EXCEPTION 'You cannot view attendance for this property' USING ERRCODE = '42501',
        HINT = 'ATTENDANCE_FORBIDDEN';
    END IF;
  END IF;

  WITH residents AS (
    SELECT s.id, s.full_name, s.admission_number, s.photo_path,
           st.room_id, st.block_id, st.floor_id, st.bed_id
      FROM public.students s
      LEFT JOIN LATERAL (
        SELECT a.room_id, a.block_id, a.floor_id, a.bed_id
          FROM public.allocations a
         WHERE a.student_id = s.id AND a.deleted_at IS NULL
           AND a.status IN ('PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION')
         ORDER BY (a.status = 'ACTIVE') DESC, a.created_at DESC
         LIMIT 1
      ) st ON true
     WHERE s.property_id = p_property_id
       AND s.tenant_id = v_tenant
       AND s.status = 'ACTIVE'
       AND s.deleted_at IS NULL
  ),
  visible AS (
    SELECT r.* FROM residents r
     WHERE (v_admin
            OR (r.block_id IS NULL AND v_view_unassigned)
            OR (r.block_id IS NOT NULL AND r.block_id = ANY (v_view_blocks)))
       AND (p_block_id IS NULL OR r.block_id = p_block_id)
       AND (v_term IS NULL
            OR r.full_name ILIKE '%' || v_term || '%'
            OR r.admission_number ILIKE '%' || v_term || '%')
  ),
  marks AS (
    SELECT DISTINCT ON (at.student_id) at.student_id, at.id, at.status, at.session, at.notes, at.marked_at,
           at.block_id
      FROM public.attendance at
     WHERE at.property_id = p_property_id AND at.attendance_date = p_date
       AND at.student_id IN (SELECT v.id FROM visible v)
     ORDER BY at.student_id, (at.session = 'DAILY') DESC, at.marked_at DESC
  ),
  on_leave AS (
    SELECT DISTINCT lr.student_id
      FROM public.leave_requests lr
     WHERE lr.property_id = p_property_id AND lr.status = 'APPROVED'
       AND lr.start_date <= p_date AND lr.end_date >= p_date
  ),
  out_pass AS (
    SELECT DISTINCT ON (op.student_id) op.* FROM public.fn_students_on_out_pass(p_property_id, p_date) op
     ORDER BY op.student_id, op.out_at DESC
  ),
  day_rows AS (
    SELECT v.*, m.id AS mark_id, m.status AS mark_status, m.session AS mark_session, m.notes AS mark_notes,
           m.marked_at AS mark_marked_at, m.block_id AS mark_block_id,
           (l.student_id IS NOT NULL) AS on_leave,
           o.pass_number, o.out_at, o.expected_in_at, o.is_overdue,
           CASE WHEN l.student_id IS NOT NULL THEN 'ON_LEAVE'
                WHEN o.student_id IS NOT NULL THEN 'OUT_PASS'
                WHEN m.status IS NOT NULL THEN m.status
                ELSE 'NOT_MARKED' END AS day_status
      FROM visible v
      LEFT JOIN marks m ON m.student_id = v.id
      LEFT JOIN on_leave l ON l.student_id = v.id
      LEFT JOIN out_pass o ON o.student_id = v.id
  ),
  filtered AS (
    SELECT * FROM day_rows d WHERE p_status IS NULL OR d.day_status = p_status
  ),
  page AS (
    SELECT f.* FROM filtered f ORDER BY f.full_name, f.id LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'date', p_date,
    'total', (SELECT count(*) FROM filtered),
    'counts', (SELECT jsonb_build_object(
                 'PRESENT', count(*) FILTER (WHERE day_status = 'PRESENT'),
                 'LATE', count(*) FILTER (WHERE day_status = 'LATE'),
                 'ABSENT', count(*) FILTER (WHERE day_status = 'ABSENT'),
                 'ON_LEAVE', count(*) FILTER (WHERE day_status = 'ON_LEAVE'),
                 'OUT_PASS', count(*) FILTER (WHERE day_status = 'OUT_PASS'),
                 'NOT_MARKED', count(*) FILTER (WHERE day_status = 'NOT_MARKED'))
                 FROM day_rows),
    'limit', v_limit,
    'offset', v_offset,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'student_id', pg.id,
               'full_name', pg.full_name,
               'admission_number', pg.admission_number,
               'photo_path', pg.photo_path,
               'block_id', pg.block_id,
               'block_name', bl.name,
               'floor_name', fl.name,
               'room_id', pg.room_id,
               'room_number', rm.room_number,
               'bed_code', bd.code,
               'status', pg.day_status,
               'on_leave', pg.on_leave,
               'out_pass', CASE WHEN pg.pass_number IS NULL AND pg.out_at IS NULL THEN NULL ELSE jsonb_build_object(
                             'pass_number', pg.pass_number, 'out_at', pg.out_at,
                             'expected_in_at', pg.expected_in_at, 'is_overdue', pg.is_overdue) END,
               'mark', CASE WHEN pg.mark_id IS NULL THEN NULL ELSE jsonb_build_object(
                         'id', pg.mark_id, 'status', pg.mark_status, 'session', pg.mark_session,
                         'notes', pg.mark_notes, 'marked_at', pg.mark_marked_at, 'block_id', pg.mark_block_id) END
             ) ORDER BY pg.full_name, pg.id)
        FROM page pg
        LEFT JOIN public.blocks bl ON bl.id = pg.block_id
        LEFT JOIN public.floors fl ON fl.id = pg.floor_id
        LEFT JOIN public.rooms rm ON rm.id = pg.room_id
        LEFT JOIN public.beds bd ON bd.id = pg.bed_id
    ), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END $$;

REVOKE ALL ON FUNCTION public.fn_attendance_day_roster(uuid, date, uuid, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_attendance_day_roster(uuid, date, uuid, text, text, integer, integer)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Realtime publication
-- ---------------------------------------------------------------------------
-- Postgres Changes applies each subscriber's SELECT policies to INSERT / UPDATE events, so a table is only
-- as visible over realtime as it is over REST. Every table below has RLS enabled with scoped SELECT
-- policies (support_ticket_messages hides is_internal_note rows from Hostel Admins; documents follow the
-- owner / staff policies). DELETE events carry only the primary key. guardian_link_reviews is added so
-- the web review card (GuardianLinkReviewCard, postgres_changes on the tenant) refreshes live.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'complaint_comments', 'leave_requests', 'documents', 'mess_menus', 'mess_menu_items', 'mess_feedback',
    'rooms', 'beds', 'support_tickets', 'support_ticket_messages', 'refunds', 'payments', 'visitors',
    'property_staff', 'property_staff_attendance', 'allocations', 'guardian_link_reviews'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 10. Capability
-- ---------------------------------------------------------------------------
INSERT INTO public.backend_capabilities (key) VALUES ('B24') ON CONFLICT DO NOTHING;
