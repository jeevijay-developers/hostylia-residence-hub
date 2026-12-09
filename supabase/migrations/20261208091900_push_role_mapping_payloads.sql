-- =============================================================================
-- Phase 6 role-mapping audit (Mobile v2 backend contract section 1.5): payload keys and recipient gates
-- for the two plan mappings whose notification rows were not yet push-ready.
--
-- Push (B16, 20261208091700) follows every unread IN_APP notifications row. The audit traced each plan
-- mapping (Student: pass decision, fee due, complaint update, notice; Warden/Admin: new pass, new
-- complaint, late return, KYC submitted, refund pending; Parent: child out/in/late, fee due, chat, notice)
-- to the code that writes its row. Two sources fall short of contract section 1.1 (title, body, audience,
-- entity key, student_id on every PARENT row); both are fixed here, additively:
--
-- 1. FEE_REMINDER (fn_send_fee_reminders, pg_cron 'fee-reminders-daily').
--    Before: IN_APP rows carried only { invoice_id, invoice_number, balance_paise, due_date, stage }, so the
--    push read "Fee reminder" with an empty body, had no audience / student_id (a parent with two children
--    could not be routed to the right child), and the parent IN_APP row ignored the portal switches: a
--    guardian with portal access turned off (link or account) still got an in-app row -- and, with B16, a
--    push -- for an invoice they cannot open (is_paying_parent requires both switches).
--    After: the same rows, same recipients for EMAIL / SMS, same idempotency keys (so no duplicates of rows
--    already sent today), plus:
--      * payload adds title, body, audience ('STUDENT' / 'PARENT'), student_id, student_name;
--      * the parent IN_APP row is only written when the link and the guardian account both have
--        portal_access_enabled and the guardian is not deleted (EMAIL / SMS to guardians unchanged: those
--        channels do not depend on the portal);
--      * each invoice is processed in its own exception block (RAISE WARNING), so one bad invoice no longer
--        aborts the whole daily run.
--    Text (English, contract section 1.1):
--      student title  'Fee due in 3 days' | 'Fee due today' | 'Fee overdue by 3 days' | 'Fee overdue by 7 days'
--      parent title   '{student_name}: fee due today' (same phrases, lower case)
--      body           'Invoice {invoice_number} · ₹{amount} · due {DD Mon}'
--
-- 2. NOTICE_BROADCAST written by the web "publish now" path (src/lib/notice.functions.ts ->
--    send-notification). That path stores only { title, body } (send-notification copies `variables`), so a
--    push could not open the notice. send-notification is deployed and shared, so instead of editing it a
--    BEFORE INSERT trigger links such a row to its notice: send-notification's idempotency key is
--    'NOTICE_BROADCAST:IN_APP:notice_broadcast:{recipient}:{referenceId}' and the web passes the notice id
--    as referenceId. The trigger only acts when that trailing uuid is a notice of the SAME tenant (and the
--    row's property, when set); it adds notice_id, priority, category, audience_type and, when the recipient
--    is a resident of the notice's property (audience STUDENT) or a portal-enabled guardian of one
--    (audience PARENT), audience + student_id. Staff rows get audience only when the notice targets one
--    staff role (WARDENS -> WARDEN, ACCOUNTANTS -> ACCOUNTANT); otherwise the app keeps the active
--    workspace. Rows from fn_fanout_notice (B7) already carry notice_id and are not touched (WHEN clause).
--    Exception-safe: any error leaves the row exactly as inserted.
--
-- Not changed (documented in contract section 1.5): GATE_PASS_REQUESTED stays warden-only (web parity);
-- COMPLAINT_CREATED goes to hostel admins and the assigned warden hears COMPLAINT_ASSIGNED; LATE_ENTRY
-- stays warden-only (B1.2); REFUND_PENDING_APPROVAL has no `audience` key, push-dispatch fills 'ADMIN'.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. fn_send_fee_reminders: push-ready IN_APP payloads + portal-gated parent IN_APP rows
--    (body otherwise identical to the deployed 20260908183000 definition)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_send_fee_reminders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  inv record;
  guardian record;
  v_count int := 0;
  v_days_diff int;
  v_stage text;
  v_key text;
  v_phrase text;
  v_amount text;
  v_body text;
  v_child text;
BEGIN
  FOR inv IN
    SELECT i.id, i.tenant_id, i.property_id, i.student_id, i.invoice_number,
           i.due_date, i.balance_paise,
           s.profile_id AS student_profile_id,
           s.email AS student_email,
           s.phone AS student_phone,
           s.full_name AS student_name
    FROM public.invoices i
    JOIN public.students s ON s.id = i.student_id
    WHERE i.deleted_at IS NULL
      AND i.status IN ('ISSUED','PARTIALLY_PAID','OVERDUE')
      AND i.balance_paise > 0
      AND i.due_date BETWEEN (current_date - INTERVAL '7 days') AND (current_date + INTERVAL '3 days')
  LOOP
    v_days_diff := (current_date - inv.due_date);
    v_stage := CASE
      WHEN v_days_diff = -3 THEN 'T-3'
      WHEN v_days_diff = 0  THEN 'DUE'
      WHEN v_days_diff = 3  THEN 'T+3'
      WHEN v_days_diff = 7  THEN 'T+7'
      ELSE NULL
    END;
    IF v_stage IS NULL THEN CONTINUE; END IF;

    BEGIN
      v_phrase := CASE v_stage
        WHEN 'T-3' THEN 'fee due in 3 days'
        WHEN 'DUE' THEN 'fee due today'
        WHEN 'T+3' THEN 'fee overdue by 3 days'
        ELSE 'fee overdue by 7 days'
      END;
      v_amount := CASE WHEN inv.balance_paise % 100 = 0
                       THEN (inv.balance_paise / 100)::text
                       ELSE to_char(inv.balance_paise / 100.0, 'FM999999999990.00') END;
      v_body := 'Invoice ' || coalesce(inv.invoice_number, '-') || ' · ₹' || v_amount
                || ' · due ' || to_char(inv.due_date, 'DD Mon');
      v_child := coalesce(NULLIF(btrim(inv.student_name), ''), 'Your child');

      IF inv.student_profile_id IS NOT NULL THEN
        v_key := 'fee:' || inv.id::text || ':student:' || v_stage;
        PERFORM public.fn_enqueue_in_app_notification(
          inv.tenant_id, inv.property_id, inv.student_profile_id,
          'FEE_REMINDER', 'fee_reminder_student',
          jsonb_build_object(
            'invoice_id', inv.id, 'invoice_number', inv.invoice_number,
            'balance_paise', inv.balance_paise, 'due_date', inv.due_date, 'stage', v_stage,
            'title', upper(left(v_phrase, 1)) || substr(v_phrase, 2),
            'body', v_body,
            'audience', 'STUDENT',
            'student_id', inv.student_id,
            'student_name', inv.student_name
          ),
          v_key
        );
        v_count := v_count + 1;
      END IF;

      IF inv.student_email IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification(
          'EMAIL', 'fee_reminder_student',
          jsonb_build_object('email', inv.student_email),
          jsonb_build_object(
            'invoice_number', inv.invoice_number, 'balance_paise', inv.balance_paise,
            'due_date', inv.due_date, 'stage', v_stage,
            'name', COALESCE(inv.student_name, 'Student')
          ),
          'FEE_REMINDER', inv.tenant_id, inv.property_id,
          'fee:' || inv.id::text || ':student-email:' || v_stage
        );
      END IF;

      IF v_stage IN ('T+3', 'T+7') AND inv.student_phone IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification(
          'SMS', 'pay_overdue',
          jsonb_build_object('phone', inv.student_phone),
          jsonb_build_object(
            'name', COALESCE(inv.student_name, 'Student'),
            'invoice', inv.invoice_number,
            'invoice_number', inv.invoice_number,
            'amount', (inv.balance_paise::numeric / 100),
            'balance_paise', inv.balance_paise,
            'due_date', inv.due_date,
            'stage', v_stage
          ),
          'FEE_OVERDUE', inv.tenant_id, inv.property_id,
          'fee:' || inv.id::text || ':student-sms:' || v_stage
        );
        v_count := v_count + 1;
      END IF;

      FOR guardian IN
        SELECT g.profile_id AS uid, g.email AS email, g.phone AS phone, g.full_name AS gname,
               -- the is_paying_parent rule (the loop already requires can_pay_fees and a live link)
               (sg.portal_access_enabled IS TRUE
                AND g.portal_access_enabled IS TRUE
                AND g.deleted_at IS NULL
                AND sg.tenant_id = inv.tenant_id) AS portal_ok
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
        WHERE sg.student_id = inv.student_id
          AND sg.unlinked_at IS NULL
          AND sg.can_pay_fees = true
          AND (g.profile_id IS NOT NULL OR g.email IS NOT NULL OR g.phone IS NOT NULL)
      LOOP
        IF guardian.uid IS NOT NULL AND guardian.portal_ok THEN
          v_key := 'fee:' || inv.id::text || ':parent:' || guardian.uid::text || ':' || v_stage;
          PERFORM public.fn_enqueue_in_app_notification(
            inv.tenant_id, inv.property_id, guardian.uid,
            'FEE_REMINDER', 'fee_reminder_parent',
            jsonb_build_object(
              'invoice_id', inv.id, 'invoice_number', inv.invoice_number,
              'balance_paise', inv.balance_paise, 'due_date', inv.due_date, 'stage', v_stage,
              'title', v_child || ': ' || v_phrase,
              'body', v_body,
              'audience', 'PARENT',
              'student_id', inv.student_id,
              'student_name', inv.student_name
            ),
            v_key
          );
          v_count := v_count + 1;
        END IF;
        IF guardian.email IS NOT NULL THEN
          PERFORM public.fn_dispatch_notification(
            'EMAIL', 'fee_reminder_parent',
            jsonb_build_object('email', guardian.email),
            jsonb_build_object(
              'invoice_number', inv.invoice_number, 'balance_paise', inv.balance_paise,
              'due_date', inv.due_date, 'stage', v_stage,
              'name', COALESCE(guardian.gname, inv.student_name, 'Parent')
            ),
            'FEE_REMINDER', inv.tenant_id, inv.property_id,
            'fee:' || inv.id::text || ':parent-email:' || COALESCE(guardian.uid::text, guardian.email) || ':' || v_stage
          );
        END IF;
        IF v_stage IN ('T+3', 'T+7') AND guardian.phone IS NOT NULL THEN
          PERFORM public.fn_dispatch_notification(
            'SMS', 'pay_overdue',
            jsonb_build_object('phone', guardian.phone),
            jsonb_build_object(
              'name', COALESCE(guardian.gname, inv.student_name, 'Parent'),
              'invoice', inv.invoice_number,
              'invoice_number', inv.invoice_number,
              'amount', (inv.balance_paise::numeric / 100),
              'balance_paise', inv.balance_paise,
              'due_date', inv.due_date,
              'stage', v_stage
            ),
            'FEE_OVERDUE', inv.tenant_id, inv.property_id,
            'fee:' || inv.id::text || ':parent-sms:' || right(guardian.phone, 4) || ':' || v_stage
          );
          v_count := v_count + 1;
        END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      -- This invoice's rows are rolled back (its idempotency keys let tomorrow's run or a manual re-run
      -- retry the same stage); the other invoices still get their reminders.
      RAISE WARNING 'fn_send_fee_reminders failed for invoice %: %', inv.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_count;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Web-published NOTICE_BROADCAST rows: link to the notice (+ audience / student_id when unambiguous)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_link_notice_broadcast_payload()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ref      text;
  v_notice   record;
  v_student  uuid;
  v_audience text;
BEGIN
  BEGIN
    IF NEW.idempotency_key IS NULL OR NEW.idempotency_key NOT LIKE 'NOTICE_BROADCAST:IN_APP:%' THEN
      RETURN NEW;
    END IF;
    -- send-notification key: NOTICE_BROADCAST:IN_APP:{template}:{recipient}:{referenceId}; the notice id is
    -- the trailing uuid (a minute bucket, when no referenceId was sent, never matches).
    v_ref := substring(NEW.idempotency_key
                       FROM ':([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$');
    IF v_ref IS NULL THEN RETURN NEW; END IF;

    SELECT nt.id, nt.property_id, nt.priority, nt.category, nt.audience_type
      INTO v_notice
      FROM public.notices nt
     WHERE nt.id = v_ref::uuid
       AND nt.tenant_id = NEW.tenant_id
       AND (NEW.property_id IS NULL OR nt.property_id = NEW.property_id)
       AND nt.deleted_at IS NULL;
    IF NOT FOUND THEN RETURN NEW; END IF;

    -- Student resident of the notice's property?
    SELECT s.id INTO v_student
      FROM public.students s
     WHERE s.profile_id = NEW.recipient_user_id
       AND s.tenant_id = NEW.tenant_id
       AND s.property_id = v_notice.property_id
       AND s.deleted_at IS NULL
     ORDER BY s.created_at DESC
     LIMIT 1;
    IF v_student IS NOT NULL THEN
      v_audience := 'STUDENT';
    ELSE
      -- Portal-enabled guardian of a resident of that property (the is_guardian_of_student rule).
      SELECT s.id INTO v_student
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
        JOIN public.students s ON s.id = sg.student_id
       WHERE g.profile_id = NEW.recipient_user_id
         AND sg.tenant_id = NEW.tenant_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.deleted_at IS NULL
         AND s.tenant_id = NEW.tenant_id
         AND s.property_id = v_notice.property_id
         AND s.deleted_at IS NULL
       ORDER BY s.full_name, s.id
       LIMIT 1;
      IF v_student IS NOT NULL THEN
        v_audience := 'PARENT';
      ELSE
        v_audience := CASE v_notice.audience_type
                        WHEN 'WARDENS' THEN 'WARDEN'
                        WHEN 'ACCOUNTANTS' THEN 'ACCOUNTANT'
                        ELSE NULL
                      END;
      END IF;
    END IF;

    -- Last statement of the block: nothing after it can fail, so NEW is either fully linked or untouched.
    NEW.payload := coalesce(NEW.payload, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
      'notice_id', v_notice.id,
      'priority', v_notice.priority,
      'category', v_notice.category,
      'audience_type', v_notice.audience_type,
      'audience', v_audience,
      'student_id', v_student
    ));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_link_notice_broadcast_payload failed for notification key %: %', NEW.idempotency_key, SQLERRM;
  END;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_link_notice_broadcast_payload() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notifications_link_notice ON public.notifications;
CREATE TRIGGER trg_notifications_link_notice
  BEFORE INSERT ON public.notifications
  FOR EACH ROW
  WHEN (NEW.event_type = 'NOTICE_BROADCAST'
        AND NEW.channel = 'IN_APP'
        AND NEW.recipient_user_id IS NOT NULL
        AND NOT (coalesce(NEW.payload, '{}'::jsonb) ? 'notice_id'))
  EXECUTE FUNCTION public.fn_link_notice_broadcast_payload();
