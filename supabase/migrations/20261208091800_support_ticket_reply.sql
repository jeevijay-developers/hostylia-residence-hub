-- =============================================================================
-- B18 (Mobile v2 backend contract): Hostel Admin support replies.
--
-- 1. fn_add_support_ticket_reply(p_ticket_id, p_message)
--    Ports the Hostel Admin branch of web addSupportTicketMessage
--    (src/lib/support-ticket.functions.ts): tenant_id is read from the ticket (never from the
--    client), author_id = auth.uid(), is_internal_note = false. Validation mirrors
--    addSupportTicketMessageSchema (message trimmed, 1..5000 chars). The web reply path raises no
--    notification and does not change the ticket status, so neither does this function.
--    Unlike the web (which only hides the composer), a CLOSED ticket is rejected server-side.
--
-- 2. fn_support_ticket_thread(p_ticket_id)  (additive, contract B18 implementation note)
--    The ticket's public thread for a Hostel Admin of the ticket's tenant, with an author label
--    resolved server-side. `profiles` is self-only under RLS, so the client cannot resolve names
--    itself (the web Super Admin view uses the service role). The label never exposes a Hostylia
--    support person's name: SELF -> own name, TENANT_ADMIN -> the colleague's name (someone who
--    holds or held a role in this tenant), anything else -> 'SUPPORT' / 'Hostylia support'.
--    Internal notes are never returned.
--
-- 3. Tighten support_ticket_messages_insert_scoped: the message's tenant_id must equal its
--    ticket's tenant_id. Before this, an admin could attach a row carrying their own tenant_id to
--    another tenant's ticket_id (and a Super Admin could mismatch the two).
--
-- Reads of tickets stay on direct RLS (support_tickets_select_scoped); closing stays on
-- fn_close_own_support_ticket(p_ticket_id).
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Reply
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_add_support_ticket_reply(p_ticket_id uuid, p_message text)
RETURNS public.support_ticket_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant_id uuid;
  v_status text;
  v_message text;
  v_row public.support_ticket_messages%ROWTYPE;
  -- Same trim set as JS String.prototype.trim (what zod's .trim() uses).
  c_ws CONSTANT text :=
    '^[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  -- FOR SHARE: a concurrent close (fn_close_own_support_ticket / Super Admin update) waits for
  -- this reply, or this reply sees the CLOSED status.
  SELECT t.tenant_id, t.status INTO v_tenant_id, v_status
    FROM public.support_tickets t
   WHERE t.id = p_ticket_id
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This support ticket could not be found.'
      USING ERRCODE = 'P0002', HINT = 'TICKET_NOT_FOUND';
  END IF;

  IF NOT public.has_tenant_role(v_uid, v_tenant_id, 'HOSTEL_ADMIN'::public.app_role) THEN
    RAISE EXCEPTION 'Only a Hostel Admin of this organisation can reply to this ticket.'
      USING ERRCODE = '42501', HINT = 'TICKET_FORBIDDEN';
  END IF;

  IF v_status = 'CLOSED' THEN
    RAISE EXCEPTION 'This ticket is closed. Raise a new ticket if the problem comes back.'
      USING ERRCODE = '23514', HINT = 'TICKET_CLOSED';
  END IF;

  v_message := regexp_replace(coalesce(p_message, ''), c_ws, '', 'g');
  IF char_length(v_message) < 1 OR char_length(v_message) > 5000 THEN
    RAISE EXCEPTION 'Write a message of 1 to 5000 characters.'
      USING ERRCODE = '22023', HINT = 'MESSAGE_INVALID';
  END IF;

  INSERT INTO public.support_ticket_messages (ticket_id, tenant_id, author_id, is_internal_note, message)
  VALUES (p_ticket_id, v_tenant_id, v_uid, false, v_message)
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_add_support_ticket_reply(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_add_support_ticket_reply(uuid, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_add_support_ticket_reply(uuid, text) IS
  'B18: Hostel Admin reply on own-tenant support ticket. tenant_id from the ticket, author = caller, never an internal note. Rejects CLOSED tickets.';

-- ---------------------------------------------------------------------------
-- 2. Thread with author labels
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_support_ticket_thread(p_ticket_id uuid)
RETURNS TABLE (
  id uuid,
  ticket_id uuid,
  author_kind text,
  author_name text,
  is_mine boolean,
  message text,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_tenant_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  SELECT t.tenant_id INTO v_tenant_id
    FROM public.support_tickets t
   WHERE t.id = p_ticket_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This support ticket could not be found.'
      USING ERRCODE = 'P0002', HINT = 'TICKET_NOT_FOUND';
  END IF;

  IF NOT public.has_tenant_role(v_uid, v_tenant_id, 'HOSTEL_ADMIN'::public.app_role) THEN
    RAISE EXCEPTION 'Only a Hostel Admin of this organisation can read this ticket.'
      USING ERRCODE = '42501', HINT = 'TICKET_FORBIDDEN';
  END IF;

  RETURN QUERY
  SELECT
    m.id,
    m.ticket_id,
    k.kind,
    CASE WHEN k.kind = 'SUPPORT' THEN 'Hostylia support'
         ELSE coalesce(nullif(btrim(p.preferred_name), ''), p.full_name, 'Hostel admin')
    END,
    (m.author_id = v_uid),
    m.message,
    m.created_at
  FROM public.support_ticket_messages m
  LEFT JOIN public.profiles p ON p.id = m.author_id
  CROSS JOIN LATERAL (
    SELECT CASE
      WHEN m.author_id = v_uid THEN 'SELF'
      -- A platform support person (now or formerly) is never named, even if they also hold a
      -- tenant role somewhere.
      WHEN EXISTS (
        SELECT 1 FROM public.platform_role_assignments pra
         WHERE pra.user_id = m.author_id AND pra.role = 'SUPER_ADMIN'::public.app_role
      ) THEN 'SUPPORT'
      -- A colleague: holds (or held) any role in this ticket's tenant.
      WHEN EXISTS (
        SELECT 1 FROM public.role_assignments ra
         WHERE ra.user_id = m.author_id AND ra.tenant_id = v_tenant_id
      ) THEN 'TENANT_ADMIN'
      ELSE 'SUPPORT'
    END AS kind
  ) k
  WHERE m.ticket_id = p_ticket_id
    AND m.tenant_id = v_tenant_id
    AND m.is_internal_note = false
  ORDER BY m.created_at ASC, m.id ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_support_ticket_thread(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_support_ticket_thread(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_support_ticket_thread(uuid) IS
  'B18: public thread of an own-tenant support ticket for a Hostel Admin, with author labels (SELF / TENANT_ADMIN named, SUPPORT never named). Internal notes excluded.';

-- ---------------------------------------------------------------------------
-- 3. Insert policy: a message's tenant_id must match its ticket's tenant_id
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS support_ticket_messages_insert_scoped ON public.support_ticket_messages;
CREATE POLICY support_ticket_messages_insert_scoped ON public.support_ticket_messages
FOR INSERT WITH CHECK (
  author_id = auth.uid()
  AND (
    public.is_super_admin(auth.uid())
    OR (
      public.has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
      AND is_internal_note = false
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.support_tickets t
     WHERE t.id = support_ticket_messages.ticket_id
       AND t.tenant_id = support_ticket_messages.tenant_id
  )
);

-- Capability flag for mobile (contract 0.6; B0 migration must be applied first).
INSERT INTO public.backend_capabilities (key) VALUES ('B18') ON CONFLICT DO NOTHING;
