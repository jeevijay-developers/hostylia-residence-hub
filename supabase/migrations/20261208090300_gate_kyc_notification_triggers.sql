-- =============================================================================
-- B1 (Mobile v2 backend contract): gate + KYC notification triggers.
--
-- Before: gate in-app notifications were sent by the web server functions only
-- (src/lib/operations.functions.ts scanGatePass / checkVisitor), so a scan or decision made from any
-- other client (mobile direct RLS, the B2/B3 RPCs) told nobody, and a gate-pass decision told nobody
-- at all (only an SMS on approval). KYC uploads never told staff.
--
-- After: AFTER-row triggers produce the in-app rows, whichever client did the write. Same mechanism as
-- 20261126090000_gate_pass_request_notifications.sql: SECURITY DEFINER, fn_enqueue_in_app_notification
-- (status DELIVERED, ON CONFLICT (tenant_id, idempotency_key) DO NOTHING), the whole body wrapped in
-- BEGIN ... EXCEPTION WHEN OTHERS THEN RAISE WARNING so a notification problem never fails or rolls
-- back the business write.
--
--   B1.1 trg_gate_passes_notify_decision      gate_passes PENDING_* / DRAFT -> APPROVED / REJECTED
--        -> student (GATE_PASS_APPROVED / GATE_PASS_REJECTED, audience STUDENT)
--        -> linked guardians (same event_type, audience PARENT)
--   B1.2 trg_gate_events_notify (student row) gate_events INSERT with student_id
--        -> linked guardians (GATE_EVENT, audience PARENT), every direction
--        -> property wardens (LATE_ENTRY, audience WARDEN), only IN + is_late
--   B1.3 trg_gate_events_notify (visitor row) gate_events INSERT with visitor_id
--        -> host student (VISITOR_GATE, audience STUDENT)
--   B1.4 trg_documents_notify_kyc_submitted   documents INSERT of a PENDING student KYC document
--        -> hostel admins of the property + wardens who can act on it (KYC_SUBMITTED)
--
-- "Linked guardians" = student_guardians sg JOIN guardians g with sg.unlinked_at IS NULL,
-- sg.portal_access_enabled, g.portal_access_enabled, g.deleted_at IS NULL, g.profile_id IS NOT NULL and
-- sg.can_view_gate_events = true -- the same gate as the gp_parent_read / ge_parent_read policies, so a
-- parent is only told about rows they can open. (Stricter than the old web loop, which ignored the
-- portal flags.)
--
-- SMS stays where it was (one path per event, nothing double-sent):
--   * gate_pass_approved SMS to the student: web decideGatePass (unchanged path, typo fixed) and the
--     B2 RPC fn_decide_gate_pass (mobile path). A decision goes through exactly one of them.
--   * late_entry SMS to guardians: web scanGatePass (kept) and the B3 gate-scan Edge Function (mobile
--     path). A scan goes through exactly one of them.
--   These triggers are IN_APP only.
--
-- The web IN_APP dispatches for gate_event / late_entry / visitor_gate are removed in the same change
-- set (operations.functions.ts), so nobody receives two in-app rows for one event.
--
-- Times in body text use the property timezone (properties.timezone, fallback Asia/Kolkata) and the
-- 'DD Mon, HH12:MI AM' format of fn_scan_overdue_gate_passes.
--
-- Payload / deep-link convention: contract section 1.1 -- title, body, audience, one entity key,
-- student_id (always on PARENT rows). No route key.
-- =============================================================================

-- ---------- helper: property-local time text ---------------------------------
-- Never raises: an unknown / blank timezone name falls back to Asia/Kolkata, a NULL timestamp gives NULL.
CREATE OR REPLACE FUNCTION public.fn_format_property_time(p_ts timestamptz, p_property_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz text;
BEGIN
  IF p_ts IS NULL THEN RETURN NULL; END IF;
  SELECT NULLIF(btrim(p.timezone), '') INTO v_tz FROM public.properties p WHERE p.id = p_property_id;
  BEGIN
    RETURN to_char(p_ts AT TIME ZONE coalesce(v_tz, 'Asia/Kolkata'), 'DD Mon, HH12:MI AM');
  EXCEPTION WHEN OTHERS THEN
    RETURN to_char(p_ts AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM');
  END;
END $$;
REVOKE ALL ON FUNCTION public.fn_format_property_time(timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_format_property_time(timestamptz, uuid) TO service_role;

-- ---------- B1.1: gate pass decided -> student + guardians -------------------
CREATE OR REPLACE FUNCTION public.fn_notify_gate_pass_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_name text;
  v_student_profile uuid;
  v_event text;
  v_word text;
  v_out text;
  v_back text;
  v_reason text;
  v_base jsonb;
  v_guardian uuid;
BEGIN
  BEGIN
    IF NEW.status NOT IN ('APPROVED', 'REJECTED') THEN RETURN NEW; END IF;

    SELECT s.full_name, s.profile_id INTO v_student_name, v_student_profile
      FROM public.students s WHERE s.id = NEW.student_id;

    v_event  := CASE WHEN NEW.status = 'APPROVED' THEN 'GATE_PASS_APPROVED' ELSE 'GATE_PASS_REJECTED' END;
    v_word   := CASE WHEN NEW.status = 'APPROVED' THEN 'approved' ELSE 'rejected' END;
    v_out    := public.fn_format_property_time(NEW.out_at, NEW.property_id);
    v_back   := public.fn_format_property_time(NEW.expected_in_at, NEW.property_id);
    v_reason := NULLIF(btrim(coalesce(NEW.decision_reason, '')), '');

    v_base := jsonb_build_object(
      'gate_pass_id', NEW.id,
      'pass_number', NEW.pass_number,
      'student_id', NEW.student_id,
      'student_name', v_student_name,
      'status', NEW.status,
      'out_at', NEW.out_at,
      'expected_in_at', NEW.expected_in_at
    );
    IF NEW.status = 'REJECTED' THEN
      v_base := v_base || jsonb_build_object('decision_reason', v_reason);
    END IF;

    -- Student
    IF v_student_profile IS NOT NULL THEN
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, v_student_profile,
        v_event, 'gate_pass_decision_student',
        v_base || jsonb_build_object(
          'audience', 'STUDENT',
          'title', 'Gate pass ' || v_word,
          'body', CASE WHEN NEW.status = 'APPROVED'
                       THEN 'Pass ' || coalesce(NEW.pass_number, '') || ' approved. Return by ' || coalesce(v_back, '-') || '.'
                       ELSE 'Pass ' || coalesce(NEW.pass_number, '') || ' was rejected'
                            || CASE WHEN v_reason IS NOT NULL THEN ': ' || v_reason ELSE '' END
                  END
        ),
        'gate_pass_decision:' || NEW.id || ':' || NEW.status || ':' || v_student_profile
      );
    END IF;

    -- Linked guardians with portal access and gate visibility
    FOR v_guardian IN
      SELECT DISTINCT g.profile_id
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = NEW.student_id
         AND sg.tenant_id = NEW.tenant_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.deleted_at IS NULL
         AND g.profile_id IS NOT NULL
         AND sg.can_view_gate_events IS TRUE
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, v_guardian,
        v_event, 'gate_pass_decision_parent',
        v_base || jsonb_build_object(
          'audience', 'PARENT',
          'title', coalesce(v_student_name, 'Your child') || ': gate pass ' || v_word,
          'body', 'Out ' || coalesce(v_out, '-') || ' · back by ' || coalesce(v_back, '-')
        ),
        'gate_pass_decision:' || NEW.id || ':' || NEW.status || ':' || v_guardian
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_gate_pass_decision failed for gate pass %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_notify_gate_pass_decision() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gate_passes_notify_decision ON public.gate_passes;
CREATE TRIGGER trg_gate_passes_notify_decision
  AFTER UPDATE OF status ON public.gate_passes
  FOR EACH ROW
  WHEN (OLD.status IN ('PENDING_WARDEN', 'PENDING_PARENT', 'DRAFT')
        AND NEW.status IN ('APPROVED', 'REJECTED'))
  EXECUTE FUNCTION public.fn_notify_gate_pass_decision();

-- ---------- B1.2 + B1.3: gate events -> guardians / wardens / host student ----
-- (Function body redefined by 20261208092000_notification_preferences_and_gate_escalation.sql: LATE_ENTRY
-- also goes to Hostel Admins when no warden covers the property, or who opted in (D-ADMIN-GATE).)
CREATE OR REPLACE FUNCTION public.fn_notify_gate_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_name text;
  v_pass_number text;
  v_at text;
  v_title text;
  v_body text;
  v_user uuid;
  v_visitor_name text;
  v_host uuid;
  v_host_profile uuid;
BEGIN
  BEGIN
    v_at := public.fn_format_property_time(NEW.event_at, NEW.property_id);

    -- ----- B1.2: student movement -----
    IF NEW.student_id IS NOT NULL THEN
      SELECT s.full_name INTO v_student_name FROM public.students s WHERE s.id = NEW.student_id;
      IF NEW.gate_pass_id IS NOT NULL THEN
        SELECT gp.pass_number INTO v_pass_number FROM public.gate_passes gp WHERE gp.id = NEW.gate_pass_id;
      END IF;

      v_title := coalesce(v_student_name, 'Your child') || CASE
                   WHEN NEW.direction = 'OUT' THEN ' left the hostel'
                   WHEN NEW.is_late THEN ' returned late'
                   ELSE ' is back'
                 END;
      v_body := coalesce(v_at, '') || CASE WHEN v_pass_number IS NOT NULL THEN ' · pass ' || v_pass_number ELSE '' END;

      FOR v_user IN
        SELECT DISTINCT g.profile_id
          FROM public.student_guardians sg
          JOIN public.guardians g ON g.id = sg.guardian_id
         WHERE sg.student_id = NEW.student_id
           AND sg.tenant_id = NEW.tenant_id
           AND sg.unlinked_at IS NULL
           AND sg.portal_access_enabled IS TRUE
           AND g.portal_access_enabled IS TRUE
           AND g.deleted_at IS NULL
           AND g.profile_id IS NOT NULL
           AND sg.can_view_gate_events IS TRUE
      LOOP
        PERFORM public.fn_enqueue_in_app_notification(
          NEW.tenant_id, NEW.property_id, v_user,
          'GATE_EVENT', 'gate_event_parent',
          jsonb_build_object(
            'title', v_title,
            'body', v_body,
            'audience', 'PARENT',
            'gate_event_id', NEW.id,
            'gate_pass_id', NEW.gate_pass_id,
            'student_id', NEW.student_id,
            'student_name', v_student_name,
            'direction', NEW.direction,
            'is_late', NEW.is_late,
            'event_at', NEW.event_at,
            'pass_number', v_pass_number
          ),
          'gate_event:' || NEW.id || ':' || v_user
        );
      END LOOP;

      -- Late return -> the wardens covering this property/block (web listPropertyWardenIds rule).
      IF NEW.direction = 'IN' AND NEW.is_late THEN
        FOR v_user IN
          SELECT DISTINCT ra.user_id
            FROM public.role_assignments ra
           WHERE ra.tenant_id = NEW.tenant_id
             AND ra.role = 'WARDEN'::app_role
             AND ra.is_active = true
             AND ra.revoked_at IS NULL
             AND ra.user_id IS NOT NULL
             AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
             AND (CASE WHEN NEW.block_id IS NOT NULL
                       THEN ra.block_id IS NULL OR ra.block_id = NEW.block_id
                       ELSE ra.block_id IS NULL END)
        LOOP
          PERFORM public.fn_enqueue_in_app_notification(
            NEW.tenant_id, NEW.property_id, v_user,
            'LATE_ENTRY', 'late_entry',
            jsonb_build_object(
              'title', 'Late return: ' || coalesce(v_student_name, 'Student'),
              'body', 'Returned at ' || coalesce(v_at, '-'),
              'audience', 'WARDEN',
              'gate_event_id', NEW.id,
              'gate_pass_id', NEW.gate_pass_id,
              'student_id', NEW.student_id,
              'student_name', v_student_name,
              'pass_number', v_pass_number,
              'event_at', NEW.event_at
            ),
            'late_entry:' || NEW.id || ':' || v_user
          );
        END LOOP;
      END IF;

    -- ----- B1.3: visitor at the gate -> host student -----
    ELSIF NEW.visitor_id IS NOT NULL THEN
      SELECT v.name, v.host_student_id INTO v_visitor_name, v_host
        FROM public.visitors v WHERE v.id = NEW.visitor_id;
      IF v_host IS NOT NULL THEN
        SELECT s.profile_id INTO v_host_profile FROM public.students s WHERE s.id = v_host;
      END IF;
      IF v_host_profile IS NOT NULL THEN
        PERFORM public.fn_enqueue_in_app_notification(
          NEW.tenant_id, NEW.property_id, v_host_profile,
          'VISITOR_GATE', 'visitor_gate',
          jsonb_build_object(
            'title', 'Your visitor ' || coalesce(v_visitor_name, '') ||
                     CASE WHEN NEW.direction = 'IN' THEN ' has arrived' ELSE ' has left' END,
            'body', coalesce(v_at, ''),
            'audience', 'STUDENT',
            'visitor_id', NEW.visitor_id,
            'visitor_name', v_visitor_name,
            -- legacy key kept so pre-B1 bell renderers that read payload.name still work
            'name', v_visitor_name,
            'direction', NEW.direction,
            'gate_event_id', NEW.id,
            'student_id', v_host,
            'event_at', NEW.event_at
          ),
          'visitor_gate:' || NEW.id
        );
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_gate_event failed for gate event %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_notify_gate_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_gate_events_notify ON public.gate_events;
CREATE TRIGGER trg_gate_events_notify
  AFTER INSERT ON public.gate_events
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_notify_gate_event();

-- ---------- B1.4: KYC submitted -> admins + wardens who can act ---------------
-- Recipients mirror who can decide the document (fn_decide_kyc_document / "documents warden update"):
--   * active HOSTEL_ADMIN assignments of the tenant, property_id NULL or the document's property;
--   * active WARDEN assignments for which warden_can_write_scope(user, tenant, property, NULL) is true
--     (property-wide wardens only; a block-scoped warden cannot review KYC).
-- The uploader is never told about their own upload (a staff member uploading on a student's behalf).
-- The idempotency key buckets created_at into 10-minute windows, so a batch upload (several documents)
-- produces one notification per staff member.
CREATE OR REPLACE FUNCTION public.fn_notify_kyc_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student_name text;
  v_bucket bigint;
  r record;
BEGIN
  BEGIN
    SELECT s.full_name INTO v_student_name
      FROM public.students s WHERE s.id = NEW.owner_id AND s.tenant_id = NEW.tenant_id;
    v_bucket := floor(extract(epoch FROM NEW.created_at) / 600)::bigint;

    FOR r IN
      SELECT DISTINCT ON (x.user_id) x.user_id, x.audience
        FROM (
          SELECT ra.user_id, 'ADMIN'::text AS audience, 0 AS prio
            FROM public.role_assignments ra
           WHERE ra.tenant_id = NEW.tenant_id
             AND ra.role = 'HOSTEL_ADMIN'::app_role
             AND ra.is_active = true
             AND ra.revoked_at IS NULL
             AND (ra.property_id IS NULL OR ra.property_id = NEW.property_id)
          UNION ALL
          SELECT ra.user_id, 'WARDEN'::text, 1
            FROM public.role_assignments ra
           WHERE NEW.property_id IS NOT NULL
             AND ra.tenant_id = NEW.tenant_id
             AND ra.role = 'WARDEN'::app_role
             AND ra.is_active = true
             AND ra.revoked_at IS NULL
             AND public.warden_can_write_scope(ra.user_id, NEW.tenant_id, NEW.property_id, NULL)
        ) x
       WHERE x.user_id IS NOT NULL
         AND x.user_id IS DISTINCT FROM NEW.created_by
       ORDER BY x.user_id, x.prio
    LOOP
      PERFORM public.fn_enqueue_in_app_notification(
        NEW.tenant_id, NEW.property_id, r.user_id,
        'KYC_SUBMITTED', 'kyc_submitted',
        jsonb_build_object(
          'title', 'KYC submitted',
          'body', coalesce(v_student_name, 'A student') || ' uploaded ' || replace(NEW.document_type, '_', ' '),
          'audience', r.audience,
          'document_id', NEW.id,
          'document_type', NEW.document_type,
          'student_id', NEW.owner_id,
          'student_name', v_student_name
        ),
        'kyc_submitted:' || NEW.owner_id || ':' || r.user_id || ':' || v_bucket
      );
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'fn_notify_kyc_submitted failed for document %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_notify_kyc_submitted() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_documents_notify_kyc_submitted ON public.documents;
CREATE TRIGGER trg_documents_notify_kyc_submitted
  AFTER INSERT ON public.documents
  FOR EACH ROW
  WHEN (NEW.owner_type = 'STUDENT'
        AND NEW.storage_bucket = 'kyc-documents'
        AND NEW.verification_status = 'PENDING'
        AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION public.fn_notify_kyc_submitted();

INSERT INTO public.backend_capabilities (key) VALUES ('B1') ON CONFLICT DO NOTHING;
