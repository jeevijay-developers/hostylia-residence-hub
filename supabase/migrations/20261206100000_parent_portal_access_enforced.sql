-- Parent access must require portal_access_enabled on the student_guardians link
-- AND on the guardian account (guardians.portal_access_enabled).
--
-- CLAUDE.md / RULES.md: parent access is granted only through a student_guardians
-- row with unlinked_at IS NULL AND portal_access_enabled = true. Until now no
-- parent-facing helper or policy checked portal_access_enabled, so a hostel
-- turning a link's portal access off had no effect on what the parent could read.
--
-- This migration adds `sg.portal_access_enabled IS TRUE AND g.portal_access_enabled IS TRUE`
-- (link-level and account-level switches; both NOT NULL DEFAULT true) to:
--   * every parent-facing SECURITY DEFINER helper (11 functions), and
--   * every RLS policy that grants a parent access through an inline
--     student_guardians join (13 policies).
-- Everything else in each definition (signature, return type, language,
-- volatility, SECURITY DEFINER, search_path, other OR branches, flags) is
-- reproduced unchanged from production. CREATE OR REPLACE keeps existing grants.
--
-- Deliberately NOT changed (admin/system flows, or no student_guardians link):
--   student_guardians_select_scoped (parent still sees that the link exists),
--   tenants_select_scoped (guardians-only branch, no link), fn_link_public_applicant,
--   fn_validate_parent_approval, fn_send_fee_reminders, fn_publish_scheduled_notices
--   (already checks it), fn_parent_linked_children (already checks it),
--   fn_guardians_guard_self_update, fn_students_guard_self_update,
--   fn_student_dependency_report, fn_permanently_delete_student, fn_register_student.
-- Storage policies (receipts_student_parent_select, avatars authenticated read)
-- go through is_paying_parent / can_read_profile_avatar -> is_guardian_of_student,
-- so they pick up the check from the functions below.
--
-- portal_access_enabled is NOT NULL DEFAULT true, so existing links keep access.
-- No data changes.

-- =============================================================================
-- 1. Helper functions
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_guardian_of_student(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_guardian_of_property(_user_id uuid, _property_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    JOIN public.students s ON s.id = sg.student_id
    WHERE s.property_id = _property_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_paying_parent(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_pay_fees, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.is_viewing_parent(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_view_finance, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_view_child_profile(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_view_child_profile, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_view_room_allocation(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_view_room_allocation, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_view_documents(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_view_documents, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_create_complaints(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_create_complaints, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_edit_own_complaints(_user_id uuid, _student_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    WHERE sg.student_id = _student_id AND sg.unlinked_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND g.profile_id = _user_id AND g.deleted_at IS NULL
      AND COALESCE(sg.can_edit_own_complaints, false) = true
  );
$function$;

CREATE OR REPLACE FUNCTION public.can_guardian_view_notices(_user_id uuid, _property_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
    JOIN public.guardians g ON g.id = sg.guardian_id
    JOIN public.students s ON s.id = sg.student_id
    WHERE g.profile_id = _user_id AND sg.unlinked_at IS NULL AND g.deleted_at IS NULL
      AND sg.portal_access_enabled IS TRUE
      AND g.portal_access_enabled IS TRUE
      AND s.property_id = _property_id AND COALESCE(sg.can_view_notices, false) = true
  );
$function$;

-- Only the PARENT branch changes; STUDENT and staff branches are untouched.
CREATE OR REPLACE FUNCTION public.can_access_conversation(_user_id uuid, _conversation_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH c AS (
    SELECT id, tenant_id, student_id FROM public.conversations WHERE id = _conversation_id
  ), p AS (
    SELECT participant_role
      FROM public.conversation_participants
     WHERE conversation_id = _conversation_id
       AND user_id = _user_id
       AND left_at IS NULL
     LIMIT 1
  )
  SELECT EXISTS (SELECT 1 FROM p)
    AND (
      -- Parent participants: must be linked, active, portal-enabled guardian for the conversation's student
      ((SELECT participant_role FROM p) = 'PARENT'
        AND EXISTS (
          SELECT 1
            FROM public.student_guardians sg
            JOIN public.guardians g ON g.id = sg.guardian_id
           WHERE sg.student_id = (SELECT student_id FROM c)
             AND sg.unlinked_at IS NULL
             AND sg.portal_access_enabled IS TRUE
             AND g.portal_access_enabled IS TRUE
             AND g.deleted_at IS NULL
             AND g.profile_id = _user_id
        ))
      OR
      -- Student participants: must own the student on the conversation
      ((SELECT participant_role FROM p) = 'STUDENT'
        AND EXISTS (
          SELECT 1 FROM public.students s
           WHERE s.id = (SELECT student_id FROM c) AND s.profile_id = _user_id
        ))
      OR
      -- Any other role: must be active staff of the conversation's tenant
      ((SELECT participant_role FROM p) NOT IN ('PARENT','STUDENT')
        AND public.has_any_tenant_role(_user_id, (SELECT tenant_id FROM c)))
    );
$function$;

-- =============================================================================
-- 2. Policies with an inline student_guardians join (parent branches only)
-- =============================================================================

DROP POLICY IF EXISTS "agreements parent read" ON public.agreements;
CREATE POLICY "agreements parent read" ON public.agreements
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = agreements.student_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.profile_id = auth.uid()
  ));

DROP POLICY IF EXISTS "allocations parent read" ON public.allocations;
CREATE POLICY "allocations parent read" ON public.allocations
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = allocations.student_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.profile_id = auth.uid()
  ));

DROP POLICY IF EXISTS att_parent_read ON public.attendance;
CREATE POLICY att_parent_read ON public.attendance
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = attendance.student_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.profile_id = auth.uid()
       AND sg.can_view_attendance = true
  ));

DROP POLICY IF EXISTS "beds parent read" ON public.beds;
CREATE POLICY "beds parent read" ON public.beds
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.allocations a
      JOIN public.student_guardians sg ON sg.student_id = a.student_id
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE a.bed_id = beds.id
       AND g.profile_id = auth.uid()
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.deleted_at IS NULL
       AND public.can_guardian_view_room_allocation(auth.uid(), a.student_id)
  ));

DROP POLICY IF EXISTS "blocks parent read" ON public.blocks;
CREATE POLICY "blocks parent read" ON public.blocks
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.allocations a
      JOIN public.student_guardians sg ON sg.student_id = a.student_id
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE a.block_id = blocks.id
       AND g.profile_id = auth.uid()
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.deleted_at IS NULL
       AND public.can_guardian_view_room_allocation(auth.uid(), a.student_id)
  ));

DROP POLICY IF EXISTS "floors parent read" ON public.floors;
CREATE POLICY "floors parent read" ON public.floors
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.allocations a
      JOIN public.student_guardians sg ON sg.student_id = a.student_id
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE a.floor_id = floors.id
       AND g.profile_id = auth.uid()
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.deleted_at IS NULL
       AND public.can_guardian_view_room_allocation(auth.uid(), a.student_id)
  ));

DROP POLICY IF EXISTS "rooms parent read" ON public.rooms;
CREATE POLICY "rooms parent read" ON public.rooms
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.allocations a
      JOIN public.student_guardians sg ON sg.student_id = a.student_id
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE a.room_id = rooms.id
       AND g.profile_id = auth.uid()
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.deleted_at IS NULL
       AND public.can_guardian_view_room_allocation(auth.uid(), a.student_id)
  ));

-- Staff and student branches unchanged; only the guardian branch gains the check.
DROP POLICY IF EXISTS "categories read tenant" ON public.complaint_categories;
CREATE POLICY "categories read tenant" ON public.complaint_categories
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    public.has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
    OR public.warden_can_read_property(auth.uid(), tenant_id, property_id)
    OR EXISTS (
      SELECT 1
        FROM public.students s
       WHERE s.property_id = complaint_categories.property_id
         AND s.profile_id = auth.uid()
         AND s.deleted_at IS NULL
    )
    OR EXISTS (
      SELECT 1
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
        JOIN public.students s ON s.id = sg.student_id
       WHERE s.property_id = complaint_categories.property_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.profile_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "complaints parent read" ON public.complaints;
CREATE POLICY "complaints parent read" ON public.complaints
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = complaints.student_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND sg.can_view_complaints = true
       AND g.profile_id = auth.uid()
       AND g.deleted_at IS NULL
  ));

DROP POLICY IF EXISTS "documents parent read" ON public.documents;
CREATE POLICY "documents parent read" ON public.documents
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    owner_type = 'STUDENT'::text
    AND EXISTS (
      SELECT 1
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = documents.owner_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.profile_id = auth.uid()
    )
    AND public.can_guardian_view_documents(auth.uid(), owner_id)
  );

DROP POLICY IF EXISTS ge_parent_read ON public.gate_events;
CREATE POLICY ge_parent_read ON public.gate_events
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    student_id IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.student_guardians sg
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE sg.student_id = gate_events.student_id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
         AND g.portal_access_enabled IS TRUE
         AND g.profile_id = auth.uid()
         AND sg.can_view_gate_events = true
    )
  );

DROP POLICY IF EXISTS gp_parent_read ON public.gate_passes;
CREATE POLICY gp_parent_read ON public.gate_passes
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.student_guardians sg
      JOIN public.guardians g ON g.id = sg.guardian_id
     WHERE sg.student_id = gate_passes.student_id
       AND sg.unlinked_at IS NULL
       AND sg.portal_access_enabled IS TRUE
       AND g.portal_access_enabled IS TRUE
       AND g.profile_id = auth.uid()
       AND sg.can_view_gate_events = true
  ));

DROP POLICY IF EXISTS mm_parent_read ON public.mess_menus;
CREATE POLICY mm_parent_read ON public.mess_menus
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    status = 'PUBLISHED'::text
    AND EXISTS (
      SELECT 1
        FROM public.students s
        JOIN public.student_guardians sg
          ON sg.student_id = s.id
         AND sg.unlinked_at IS NULL
         AND sg.portal_access_enabled IS TRUE
        JOIN public.guardians g ON g.id = sg.guardian_id
       WHERE s.property_id = mess_menus.property_id
         AND g.profile_id = auth.uid()
         AND g.portal_access_enabled IS TRUE
    )
  );
