-- =============================================================================
-- B22 (Mobile v2 backend contract): fn_admin_update_complaint(p_complaint_id, p_patch).
--
-- Ports the update branch of web saveAdminComplaint (src/lib/property-complaints.functions.ts),
-- including its COMPLAINT_UPDATED_BY_ADMIN audit row (audit_logs has no client INSERT policy).
--
-- Patch semantics: a key that is present means "set it", an absent key means "unchanged".
-- Allowed keys: title, description, category_id, priority, status, resolution_summary, assigned_to,
-- sla_due_at. Student / room / bed / created_at edits stay on the web.
--
-- Authorization is property-scoped (is_hostel_admin), stricter than web's tenant-level
-- has_tenant_role check (contract open point 5).
--
-- Only the columns that actually change are written (dynamic UPDATE), so column-specific triggers
-- (trg_complaints_validate_assignee, trg_complaints_status_transition, ...) only fire for real
-- changes, exactly like web's partial patch. Every complaint trigger still applies: transitions,
-- resolution summary, assignee scope, COMPLAINT_ASSIGNED / COMPLAINT_RESOLVED notifications.
--
-- Same patch twice -> the second call changes nothing and returns changed: [] (no audit row).
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_admin_update_complaint(p_complaint_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  c public.complaints%ROWTYPE;
  v_key text;
  v_text text;
  v_uuid uuid;
  v_ts timestamptz;
  v_assignee uuid;
  v_target text;
  v_summary text;
  v_entering boolean;
  v_sets text[] := ARRAY[]::text[];
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed text[] := ARRAY[]::text[];
  v_status text;
  c_ws CONSTANT text :=
    '^[\s   -     　﻿]+|[\s   -     　﻿]+$';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'The patch must be a JSON object' USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF v_key NOT IN ('title', 'description', 'category_id', 'priority', 'status',
                     'resolution_summary', 'assigned_to', 'sla_due_at') THEN
      RAISE EXCEPTION 'The field "%" cannot be changed here', v_key
        USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
    END IF;
    -- Only assigned_to and resolution_summary may be null; every value must be a JSON string.
    IF jsonb_typeof(p_patch -> v_key) = 'null' THEN
      IF v_key NOT IN ('assigned_to', 'resolution_summary') THEN
        RAISE EXCEPTION 'The field "%" cannot be empty', v_key
          USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
      END IF;
    ELSIF jsonb_typeof(p_patch -> v_key) <> 'string' THEN
      RAISE EXCEPTION 'The field "%" must be text', v_key
        USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
    END IF;
  END LOOP;

  SELECT * INTO c FROM public.complaints
   WHERE id = p_complaint_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This complaint could not be found.' USING ERRCODE = 'P0002', HINT = 'COMPLAINT_NOT_FOUND';
  END IF;

  IF NOT public.is_hostel_admin(v_uid, c.tenant_id, c.property_id) THEN
    RAISE EXCEPTION 'Only a Hostel Admin can manage this property''s complaints.'
      USING ERRCODE = '42501', HINT = 'COMPLAINT_FORBIDDEN';
  END IF;

  -- ---- title / description ----
  IF p_patch ? 'title' THEN
    v_text := btrim(p_patch ->> 'title');
    IF char_length(v_text) < 3 OR char_length(v_text) > 160 THEN
      RAISE EXCEPTION 'The title must be 3 to 160 characters' USING ERRCODE = '22023', HINT = 'COMPLAINT_TITLE_INVALID';
    END IF;
    IF v_text IS DISTINCT FROM c.title THEN
      v_sets := array_append(v_sets, format('title = %L', v_text));
      v_changed := array_append(v_changed, 'title');
      v_before := v_before || jsonb_build_object('title', c.title);
      v_after := v_after || jsonb_build_object('title', v_text);
    END IF;
  END IF;

  IF p_patch ? 'description' THEN
    v_text := btrim(p_patch ->> 'description');
    IF char_length(v_text) < 5 OR char_length(v_text) > 4000 THEN
      RAISE EXCEPTION 'The description must be 5 to 4000 characters'
        USING ERRCODE = '22023', HINT = 'COMPLAINT_DESCRIPTION_INVALID';
    END IF;
    IF v_text IS DISTINCT FROM c.description THEN
      v_sets := array_append(v_sets, format('description = %L', v_text));
      v_changed := array_append(v_changed, 'description');
      v_before := v_before || jsonb_build_object('description', c.description);
      v_after := v_after || jsonb_build_object('description', v_text);
    END IF;
  END IF;

  -- ---- category ----
  IF p_patch ? 'category_id' THEN
    BEGIN
      v_uuid := (p_patch ->> 'category_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'That category is not available for this property.'
        USING ERRCODE = '22023', HINT = 'COMPLAINT_CATEGORY_INVALID';
    END;
    IF v_uuid IS DISTINCT FROM c.category_id THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.complaint_categories cc
         WHERE cc.id = v_uuid AND cc.property_id = c.property_id
           AND cc.is_active AND cc.deleted_at IS NULL
      ) THEN
        RAISE EXCEPTION 'That category is not available for this property.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_CATEGORY_INVALID';
      END IF;
      v_sets := array_append(v_sets, format('category_id = %L', v_uuid));
      v_changed := array_append(v_changed, 'category_id');
      v_before := v_before || jsonb_build_object('category_id', c.category_id);
      v_after := v_after || jsonb_build_object('category_id', v_uuid);
    END IF;
  END IF;

  -- ---- priority ----
  IF p_patch ? 'priority' THEN
    v_text := p_patch ->> 'priority';
    IF v_text NOT IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT') THEN
      RAISE EXCEPTION 'Priority must be LOW, MEDIUM, HIGH or URGENT'
        USING ERRCODE = '22023', HINT = 'COMPLAINT_PRIORITY_INVALID';
    END IF;
    IF v_text IS DISTINCT FROM c.priority THEN
      v_sets := array_append(v_sets, format('priority = %L', v_text));
      v_changed := array_append(v_changed, 'priority');
      v_before := v_before || jsonb_build_object('priority', c.priority);
      v_after := v_after || jsonb_build_object('priority', v_text);
    END IF;
  END IF;

  -- ---- assignee (web assertWarden) ----
  v_assignee := c.assigned_to;
  IF p_patch ? 'assigned_to' THEN
    BEGIN
      v_assignee := (p_patch ->> 'assigned_to')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'That warden can''t take complaints for this property or block.'
        USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_INVALID';
    END;
    IF v_assignee IS DISTINCT FROM c.assigned_to THEN
      IF v_assignee IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.role_assignments ra
         WHERE ra.user_id = v_assignee
           AND ra.tenant_id = c.tenant_id
           AND ra.property_id = c.property_id
           AND ra.role = 'WARDEN'::public.app_role
           AND ra.is_active
           AND (ra.block_id IS NULL OR ra.block_id = c.block_id)
           AND (ra.permissions ->> 'complaints') IS DISTINCT FROM 'false'
      ) THEN
        RAISE EXCEPTION 'That warden can''t take complaints for this property or block.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_INVALID';
      END IF;
      v_sets := array_append(v_sets, format('assigned_to = %L', v_assignee));
      v_sets := array_append(v_sets, CASE WHEN v_assignee IS NULL THEN 'assigned_at = NULL'
                                          ELSE 'assigned_at = now()' END);
      v_changed := array_append(v_changed, 'assigned_to');
      v_before := v_before || jsonb_build_object('assigned_to', c.assigned_to, 'assigned_at', c.assigned_at);
      v_after := v_after || jsonb_build_object('assigned_to', v_assignee,
                                               'assigned_at', CASE WHEN v_assignee IS NULL THEN NULL ELSE now() END);
    END IF;
  END IF;

  -- ---- status (web COMPLAINT_STATUS_TRANSITIONS / assertTransition) ----
  v_target := coalesce(p_patch ->> 'status', c.status);
  -- Assigning a warden to an open complaint moves it to Assigned (same as the Assign action).
  IF NOT (p_patch ? 'status')
     AND v_assignee IS NOT NULL
     AND v_assignee IS DISTINCT FROM c.assigned_to
     AND c.status IN ('OPEN', 'REOPENED') THEN
    v_target := 'ASSIGNED';
  END IF;
  IF v_target NOT IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'RESOLVED',
                      'CLOSED', 'REOPENED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Unknown complaint status' USING ERRCODE = '22023', HINT = 'COMPLAINT_STATUS_INVALID';
  END IF;
  IF v_target <> c.status THEN
    IF v_target = 'CLOSED' THEN
      RAISE EXCEPTION 'Complaints close automatically 48 hours after they are resolved.'
        USING ERRCODE = '23514', HINT = 'COMPLAINT_CLOSE_AUTOMATIC';
    END IF;
    IF v_target = 'REOPENED' THEN
      RAISE EXCEPTION 'Use the reopen override to reopen a resolved or closed complaint.'
        USING ERRCODE = '23514', HINT = 'COMPLAINT_USE_REOPEN_OVERRIDE';
    END IF;
    -- Parenthesized: PL/pgSQL would otherwise end the IF condition at the CASE's first THEN.
    IF NOT (CASE c.status
              WHEN 'OPEN'                THEN v_target IN ('ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
              WHEN 'ASSIGNED'            THEN v_target IN ('IN_PROGRESS', 'RESOLVED')
              WHEN 'IN_PROGRESS'         THEN v_target IN ('RESOLVED')
              WHEN 'REOPENED'            THEN v_target IN ('ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
              WHEN 'WAITING_FOR_STUDENT' THEN v_target IN ('IN_PROGRESS', 'RESOLVED')
              ELSE false
            END) THEN
      RAISE EXCEPTION 'A % complaint can''t be moved to %.',
        lower(replace(c.status, '_', ' ')), lower(replace(v_target, '_', ' '))
        USING ERRCODE = '23514', HINT = 'COMPLAINT_TRANSITION_INVALID';
    END IF;
    v_sets := array_append(v_sets, format('status = %L', v_target));
    v_changed := array_append(v_changed, 'status');
    v_before := v_before || jsonb_build_object('status', c.status);
    v_after := v_after || jsonb_build_object('status', v_target);
  END IF;
  IF v_target = 'ASSIGNED' AND v_assignee IS NULL THEN
    RAISE EXCEPTION 'An assigned complaint needs a warden.'
      USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_REQUIRED';
  END IF;

  -- ---- resolution summary (only meaningful for a resolved target, as on web) ----
  IF v_target = 'RESOLVED' THEN
    v_entering := c.status <> 'RESOLVED';
    IF v_entering
       OR (p_patch ? 'resolution_summary'
           AND coalesce(p_patch ->> 'resolution_summary', '') IS DISTINCT FROM coalesce(c.resolution_summary, '')) THEN
      v_summary := regexp_replace(coalesce(p_patch ->> 'resolution_summary', ''), c_ws, '', 'g');
      IF char_length(v_summary) < 3 THEN
        RAISE EXCEPTION 'Please enter at least 3 characters for the resolution summary.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_SUMMARY_REQUIRED';
      END IF;
      IF char_length(v_summary) > 2000 THEN
        RAISE EXCEPTION 'The resolution summary is too long (maximum 2000 characters).'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_SUMMARY_INVALID';
      END IF;
      IF v_summary IS DISTINCT FROM c.resolution_summary THEN
        v_sets := array_append(v_sets, format('resolution_summary = %L', v_summary));
        v_changed := array_append(v_changed, 'resolution_summary');
        v_before := v_before || jsonb_build_object('resolution_summary', c.resolution_summary);
        v_after := v_after || jsonb_build_object('resolution_summary', v_summary);
      END IF;
    END IF;
    IF v_entering THEN
      v_sets := array_append(v_sets, format('resolved_by = %L', v_uid));
      v_before := v_before || jsonb_build_object('resolved_by', c.resolved_by);
      v_after := v_after || jsonb_build_object('resolved_by', v_uid);
    END IF;
  END IF;

  -- ---- SLA due ----
  IF p_patch ? 'sla_due_at' THEN
    BEGIN
      v_ts := (p_patch ->> 'sla_due_at')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Enter a valid SLA due date and time' USING ERRCODE = '22023', HINT = 'COMPLAINT_SLA_INVALID';
    END;
    IF v_ts IS DISTINCT FROM c.sla_due_at THEN
      IF v_ts <= c.created_at THEN
        RAISE EXCEPTION 'The SLA due time must be after the raised time.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_SLA_INVALID';
      END IF;
      v_sets := array_append(v_sets, format('sla_due_at = %L::timestamptz', v_ts));
      v_changed := array_append(v_changed, 'sla_due_at');
      v_before := v_before || jsonb_build_object('sla_due_at', c.sla_due_at);
      v_after := v_after || jsonb_build_object('sla_due_at', v_ts);
      -- A due time moved into the future is no longer breached; the SLA scan marks it again later.
      IF v_ts > now() AND c.sla_breached_at IS NOT NULL THEN
        v_sets := array_append(v_sets, 'sla_breached_at = NULL');
        v_before := v_before || jsonb_build_object('sla_breached_at', c.sla_breached_at);
        v_after := v_after || jsonb_build_object('sla_breached_at', NULL);
      END IF;
    END IF;
  END IF;

  IF cardinality(v_sets) = 0 THEN
    RETURN jsonb_build_object('id', c.id, 'complaint_number', c.complaint_number,
                              'status', c.status, 'changed', '[]'::jsonb);
  END IF;

  -- Every value above is a literal quoted with %L, so the statement carries no caller-controlled SQL.
  EXECUTE format('UPDATE public.complaints SET %s WHERE id = %L RETURNING status',
                 array_to_string(v_sets, ', '), c.id)
     INTO v_status;

  INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id,
                                 before_data, after_data, metadata)
  VALUES (c.tenant_id, c.property_id, v_uid, 'COMPLAINT_UPDATED_BY_ADMIN', 'complaints', c.id,
          v_before, v_after,
          jsonb_build_object('complaint_number', c.complaint_number, 'channel', 'mobile'));

  RETURN jsonb_build_object('id', c.id, 'complaint_number', c.complaint_number,
                            'status', v_status, 'changed', to_jsonb(v_changed));
END $$;

REVOKE ALL ON FUNCTION public.fn_admin_update_complaint(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_update_complaint(uuid, jsonb) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B22') ON CONFLICT DO NOTHING;
