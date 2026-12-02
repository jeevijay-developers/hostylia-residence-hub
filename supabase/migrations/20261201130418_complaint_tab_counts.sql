-- Complaints tab: every count the page shows, in ONE statement.
--
-- The tab used to send 16 separate count(*) requests on every load and on every realtime change
-- (9 for the KPI tiles, 7 for the status chips). Each paid the full RLS planning cost of
-- v_complaints_feed (~80 ms), and under load some of them passed the 8 s statement timeout and
-- came back as HTTP 500s. This returns the same numbers from one scan.
--
-- SECURITY INVOKER (the default) over v_complaints_feed, itself security_invoker: the caller's own
-- RLS decides which complaints are counted — exactly the rows the list shows them. Filters mirror
-- feedQuery() in src/lib/property-complaints.ts:
--   p_block_id     NULL = all blocks, 'none' = complaints with no block, else a block uuid
--   p_q            search term, already stripped of , ( ) * % \ by the client; matched like the
--                  list's ilike on complaint number, title, student name and room number
--   p_mine_for     a Warden's own queue: unassigned complaints plus those assigned to this user
-- Status groups are the chips' groups (STATUS_GROUPS): Open = OPEN / REOPENED / WAITING_FOR_STUDENT.
-- "Unresolved" is the app-wide open definition (OPEN_COMPLAINT_STATUSES).

CREATE OR REPLACE FUNCTION public.fn_complaint_tab_counts(
  p_property_id uuid,
  p_resolved_since timestamptz,
  p_category_id uuid DEFAULT NULL,
  p_block_id text DEFAULT NULL,
  p_priority text DEFAULT NULL,
  p_q text DEFAULT NULL,
  p_urgent_only boolean DEFAULT false,
  p_unresolved_only boolean DEFAULT false,
  p_mine_for uuid DEFAULT NULL
)
RETURNS TABLE (
  all_count bigint,
  open_count bigint,
  assigned_count bigint,
  in_progress_count bigint,
  resolved_count bigint,
  closed_count bigint,
  cancelled_count bigint,
  unresolved_count bigint,
  resolved_since_count bigint,
  sla_breached_count bigint
)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH f AS (
    SELECT c.status, c.resolved_at, c.sla_due_at, c.sla_breached_at
      FROM public.v_complaints_feed c
     WHERE c.property_id = p_property_id
       AND (p_category_id IS NULL OR c.category_id = p_category_id)
       AND (
         p_block_id IS NULL
         OR (p_block_id = 'none' AND c.block_id IS NULL)
         OR (p_block_id <> 'none' AND c.block_id::text = p_block_id)
       )
       AND (p_priority IS NULL OR c.priority = p_priority)
       AND (
         NOT p_urgent_only
         OR (
           c.status IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'REOPENED')
           AND c.priority IN ('URGENT', 'HIGH')
         )
       )
       AND (
         NOT p_unresolved_only
         OR c.status IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'REOPENED')
       )
       AND (p_mine_for IS NULL OR c.assigned_to IS NULL OR c.assigned_to = p_mine_for)
       AND (
         coalesce(btrim(p_q), '') = ''
         OR c.complaint_number ILIKE '%' || btrim(p_q) || '%'
         OR c.title ILIKE '%' || btrim(p_q) || '%'
         OR c.student_full_name ILIKE '%' || btrim(p_q) || '%'
         OR c.room_number ILIKE '%' || btrim(p_q) || '%'
       )
  )
  SELECT
    count(*),
    count(*) FILTER (WHERE status IN ('OPEN', 'REOPENED', 'WAITING_FOR_STUDENT')),
    count(*) FILTER (WHERE status = 'ASSIGNED'),
    count(*) FILTER (WHERE status = 'IN_PROGRESS'),
    count(*) FILTER (WHERE status = 'RESOLVED'),
    count(*) FILTER (WHERE status = 'CLOSED'),
    count(*) FILTER (WHERE status = 'CANCELLED'),
    count(*) FILTER (
      WHERE status IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'REOPENED')
    ),
    count(*) FILTER (
      WHERE status IN ('RESOLVED', 'CLOSED') AND resolved_at >= p_resolved_since
    ),
    count(*) FILTER (
      WHERE status IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'REOPENED')
        AND (sla_breached_at IS NOT NULL OR sla_due_at < now())
    )
  FROM f;
$$;

REVOKE ALL ON FUNCTION public.fn_complaint_tab_counts(uuid, timestamptz, uuid, text, text, text, boolean, boolean, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_tab_counts(uuid, timestamptz, uuid, text, text, text, boolean, boolean, uuid)
  TO authenticated;
