-- Wire the WHATSAPP channel (MSG91 named-variable templates added to send-notification) into:
--   * fn_send_fee_reminders(): fee_reminder_student / fee_reminder_parent (every stage, same cadence as
--     the existing EMAIL dispatch) and pay_overdue (T+3 / T+7 only, same cadence as the existing SMS
--     dispatch). Body otherwise identical to the deployed 20261208091900 definition (push-ready IN_APP
--     payloads + portal-gated parent IN_APP rows) -- EMAIL / SMS / IN_APP are unchanged.
--   * fn_scan_subscription_expiry(): sub_expiry to each HOSTEL_ADMIN with a reachable phone, alongside
--     the existing IN_APP dispatch. Body otherwise identical to the deployed 20261208092100 definition.
-- Never fails the caller: each new WHATSAPP call sits in the same exception-safe block as the function
-- it was added to (per-invoice / per-admin), so one bad send does not stop the rest of the run.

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

      -- WhatsApp (MSG91 fee_reminder_student): same cadence as the EMAIL dispatch above.
      IF inv.student_phone IS NOT NULL THEN
        PERFORM public.fn_dispatch_notification(
          'WHATSAPP', 'fee_reminder_student',
          jsonb_build_object('phone', inv.student_phone),
          jsonb_build_object(
            'invoice_number', inv.invoice_number, 'balance_paise', inv.balance_paise,
            'due_date', inv.due_date, 'stage', v_stage,
            'name', COALESCE(inv.student_name, 'Student')
          ),
          'FEE_REMINDER', inv.tenant_id, inv.property_id,
          'fee:' || inv.id::text || ':student-whatsapp:' || v_stage
        );
        v_count := v_count + 1;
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

        -- Same event, over WhatsApp (MSG91 pay_overdue named-variable template).
        PERFORM public.fn_dispatch_notification(
          'WHATSAPP', 'pay_overdue',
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
          'fee:' || inv.id::text || ':student-whatsapp-overdue:' || v_stage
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
        -- WhatsApp (MSG91 fee_reminder_parent): same cadence as the EMAIL dispatch above.
        IF guardian.phone IS NOT NULL THEN
          PERFORM public.fn_dispatch_notification(
            'WHATSAPP', 'fee_reminder_parent',
            jsonb_build_object('phone', guardian.phone),
            jsonb_build_object(
              'invoice_number', inv.invoice_number, 'balance_paise', inv.balance_paise,
              'due_date', inv.due_date, 'stage', v_stage,
              'name', COALESCE(guardian.gname, inv.student_name, 'Parent')
            ),
            'FEE_REMINDER', inv.tenant_id, inv.property_id,
            'fee:' || inv.id::text || ':parent-whatsapp:' || right(guardian.phone, 4) || ':' || v_stage
          );
          v_count := v_count + 1;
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

          -- Same event, over WhatsApp (MSG91 pay_overdue named-variable template).
          PERFORM public.fn_dispatch_notification(
            'WHATSAPP', 'pay_overdue',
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
            'fee:' || inv.id::text || ':parent-whatsapp-overdue:' || right(guardian.phone, 4) || ':' || v_stage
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

-- ---------------------------------------------------------------------------
-- fn_scan_subscription_expiry(): add WHATSAPP (sub_expiry) to each admin whose profile has a phone,
-- alongside the existing IN_APP dispatch. Never fails the scan for one subscription/admin.
CREATE OR REPLACE FUNCTION public.fn_scan_subscription_expiry()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
  v_admin uuid;
  v_admin_phone text;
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

      FOR v_admin, v_admin_phone IN
        SELECT ra.user_id, NULLIF(btrim(coalesce(p.phone, '')), '')
          FROM public.role_assignments ra
          JOIN public.profiles p ON p.id = ra.user_id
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

        -- WhatsApp (MSG91 sub_expiry named-variable template): one send per admin per scan run.
        IF v_admin_phone IS NOT NULL THEN
          PERFORM public.fn_dispatch_notification(
            'WHATSAPP', 'sub_expiry',
            jsonb_build_object('phone', v_admin_phone),
            jsonb_build_object(
              'plan_name', r.plan_name,
              'ends_at', r.ends_at
            ),
            CASE WHEN v_state = 'ENDED' THEN 'SUBSCRIPTION_EXPIRED' ELSE 'SUBSCRIPTION_EXPIRING' END,
            r.tenant_id, NULL,
            'subscription_expiry_whatsapp:' || r.id::text || ':' || to_char(r.ends_at, 'YYYYMMDD') || ':'
              || v_state || ':' || v_admin::text
          );
          v_sent := v_sent + 1;
        END IF;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fn_scan_subscription_expiry failed for subscription %: %', r.id, SQLERRM;
    END;
  END LOOP;
  RETURN jsonb_build_object('tenants', v_tenants, 'notified', v_sent);
END $$;

REVOKE ALL ON FUNCTION public.fn_send_fee_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_send_fee_reminders() TO service_role;
REVOKE ALL ON FUNCTION public.fn_scan_subscription_expiry() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_scan_subscription_expiry() TO service_role;
