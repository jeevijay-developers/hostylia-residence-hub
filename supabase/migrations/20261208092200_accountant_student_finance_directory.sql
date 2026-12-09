-- =============================================================================
-- B25 (Mobile v2 backend contract, step S3, 2026-12-08): accountant student access.
--
-- Before: policy "students accountant read" let EVERY Accountant read EVERY column of EVERY student of
-- the tenant (phone, email, date of birth, photo, academic and metadata), `guardians_select_scoped` gave
-- them every guardian (phone, email, address) tenant-wide and `student_guardians_select_scoped` every link
-- row. Accountants are property-scoped staff whose job is money, so this was both too wide (tenant, not
-- property) and too deep (PII, not finance identity). CLAUDE.md: "an Accountant's finance-only view of
-- student data needs a secure view, not raw table RLS".
--
-- After (decision D-S3, recorded in mobile docs/V2-PLAN.md section 2):
--   * Finance-only Accountant (the default): no base-table read of students / guardians /
--     student_guardians at all. Finance screens read a FINANCE IDENTITY through SECURITY DEFINER RPCs,
--     scoped to properties the accountant is assigned to (active, unrevoked role_assignments row whose
--     property_id is NULL or matches):
--       fn_student_finance_labels(ids[])       name, admission no, status, archived flag / time, portal-account
--                                              flag, and the current stay (room / bed label, dates, fee
--                                              plan, rent / deposit snapshots) for up to 500 ids
--       fn_student_finance_directory(...)      the same row shape, paged / searched (name or admission
--                                              number only) / filtered (incl. "owes dues") for one property
--       fn_student_finance_counts(property)    filter-chip head counts
--     Never phone, email, DOB, gender, photo, academic, metadata, guardians or KYC.
--   * Accountant explicitly granted a student-facing module by the Hostel Admin on a property (an
--     explicit `true` for a students_* / attendance_* / complaints / gate_passes_* / visitors_* /
--     gate_events / mess_menus key): keeps full student rows for THAT property only (was tenant-wide),
--     because those shared web workspaces (student profile, attendance roster, gate desk, complaints,
--     mess feedback) are people-facing. Guardians and link rows only with a students_* key (the student
--     profile's guardian card); no operational module reads guardians from the browser.
--   * Every other role keeps its access: the same predicates, re-expressed without the ACCOUNTANT branch.
--     One deliberate tightening (review fix, 2026-12-08): the tenant-wide student_guardians branch is now
--     HOSTEL_ADMIN / WARDEN with an unrevoked assignment (was ANY active role, so a STUDENT or PARENT
--     role_assignments row read every family's links). Students / parents still read their own links.
--
-- Also (consumers that read `students` through the caller's RLS and would otherwise break for
-- finance-only accountants):
--   * fn_add_student_charge (SECURITY INVOKER) found the student through RLS. It now resolves the
--     student through fn_student_finance_labels (same "Student not found" for anyone without access) and
--     still authorises with can_create_invoices / can_create_payments. Body otherwise verbatim (deployed
--     definition read with pg_get_functiondef on 2026-12-08).
--   * fn_aging_invoices (SECURITY INVOKER) joined students for the name. It now uses
--     fn_student_finance_name (same access rule), so the Reports aging table keeps its names.
--
-- Apply order: after 20261208092100 (B24). Nothing in 090000..092100 redefines the objects replaced here.
-- Web and mobile switch to the RPCs only once capability 'B25' is published (before that the RPCs are
-- missing, PGRST202, and both apps keep the pre-B25 direct reads, which still work because the old
-- policies are still there). Dropping the policy and publishing the capability happen in this one
-- transaction, so there is no window where the policy is gone but clients do not know.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Access helpers
-- ---------------------------------------------------------------------------

-- Who may read a student's FINANCE IDENTITY at a property (internal; used by the RPCs below):
-- super admin; the tenant's Hostel Admin; an active, unrevoked Accountant assigned to the property (or
-- tenant-wide); an active, unrevoked Warden of the property who can see students or finance there. Never
-- students or parents (their own data has its own policies).
CREATE OR REPLACE FUNCTION public.fn_student_finance_access(_user_id uuid, _tenant_id uuid, _property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL AND _tenant_id IS NOT NULL AND _property_id IS NOT NULL AND (
       public.is_super_admin(_user_id)
    OR public.has_tenant_role(_user_id, _tenant_id, 'HOSTEL_ADMIN'::public.app_role)
    OR EXISTS (
         SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = _user_id AND ra.tenant_id = _tenant_id
            AND ra.role = 'ACCOUNTANT'::public.app_role
            AND ra.is_active AND ra.revoked_at IS NULL
            AND (ra.property_id IS NULL OR ra.property_id = _property_id))
    OR (EXISTS (
         SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = _user_id AND ra.tenant_id = _tenant_id
            AND ra.role = 'WARDEN'::public.app_role
            AND ra.is_active AND ra.revoked_at IS NULL
            AND (ra.property_id IS NULL OR ra.property_id = _property_id))
        AND (public.can_view_students(_user_id, _tenant_id, _property_id)
          OR public.can_view_invoices(_user_id, _tenant_id, _property_id)
          OR public.can_view_payments(_user_id, _tenant_id, _property_id)))
  )
$$;

REVOKE ALL ON FUNCTION public.fn_student_finance_access(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_student_finance_access(uuid, uuid, uuid) TO service_role;

-- Policy helper: the CALLER is an Accountant explicitly granted (`true`) one of the given permission
-- keys on this property. Uses auth.uid() (no user argument), so it is not an oracle about other users.
CREATE OR REPLACE FUNCTION public.fn_accountant_has_explicit_key(_tenant_id uuid, _property_id uuid, _keys text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments ra
     WHERE ra.user_id = auth.uid() AND ra.tenant_id = _tenant_id
       AND ra.role = 'ACCOUNTANT'::public.app_role
       AND ra.is_active AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND EXISTS (SELECT 1 FROM unnest(_keys) AS k(key) WHERE (ra.permissions ->> k.key) = 'true')
  )
$$;

REVOKE ALL ON FUNCTION public.fn_accountant_has_explicit_key(uuid, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_accountant_has_explicit_key(uuid, uuid, text[]) TO authenticated, service_role;

-- Full student rows for an Accountant: only with a student-facing module grant on that property.
CREATE OR REPLACE FUNCTION public.fn_accountant_reads_student_rows(_tenant_id uuid, _property_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.fn_accountant_has_explicit_key(_tenant_id, _property_id, ARRAY[
    'students_view', 'students_create', 'students_edit', 'students_delete',
    'attendance_view', 'attendance_create', 'attendance_edit', 'attendance_delete',
    'complaints',
    'gate_passes_view', 'gate_passes_create', 'gate_passes_edit', 'gate_passes_delete',
    'visitors_view', 'visitors_create', 'visitors_edit', 'visitors_delete',
    'gate_events', 'mess_menus'
  ])
$$;

REVOKE ALL ON FUNCTION public.fn_accountant_reads_student_rows(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_accountant_reads_student_rows(uuid, uuid) TO authenticated, service_role;

-- Guardians / link rows for an Accountant: only with a students_* key (the student profile's guardian
-- card). Looked up through the student, so the link's student must be at a granted property.
CREATE OR REPLACE FUNCTION public.fn_accountant_reads_student_link(_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.students s
     WHERE s.id = _student_id
       AND public.fn_accountant_has_explicit_key(s.tenant_id, s.property_id,
             ARRAY['students_view', 'students_create', 'students_edit', 'students_delete'])
  )
$$;

REVOKE ALL ON FUNCTION public.fn_accountant_reads_student_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_accountant_reads_student_link(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_accountant_reads_guardian(_guardian_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.student_guardians sg
      JOIN public.students s ON s.id = sg.student_id
     WHERE sg.guardian_id = _guardian_id
       AND public.fn_accountant_has_explicit_key(s.tenant_id, s.property_id,
             ARRAY['students_view', 'students_create', 'students_edit', 'students_delete'])
  )
$$;

REVOKE ALL ON FUNCTION public.fn_accountant_reads_guardian(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_accountant_reads_guardian(uuid) TO authenticated, service_role;

-- The CALLER is tenant staff who works with families: an active, unrevoked HOSTEL_ADMIN or WARDEN
-- assignment in the tenant. (Was `has_any_tenant_role` = any active role, which let every STUDENT / PARENT
-- role_assignments row - fn_post_login_link creates STUDENT ones - read every family's guardian links in
-- the tenant, and ignored revoked_at.) Students and parents keep their own links through the
-- is_own_student and own-guardian branches of the policy; accountants through
-- fn_accountant_reads_student_link; Super Admins through is_super_admin. The name is kept from the first
-- draft of this migration.
CREATE OR REPLACE FUNCTION public.fn_has_non_accountant_tenant_role(_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments ra
     WHERE ra.user_id = auth.uid() AND ra.tenant_id = _tenant_id
       AND ra.role IN ('HOSTEL_ADMIN'::public.app_role, 'WARDEN'::public.app_role)
       AND ra.is_active = true AND ra.revoked_at IS NULL
  )
$$;

REVOKE ALL ON FUNCTION public.fn_has_non_accountant_tenant_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_has_non_accountant_tenant_role(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Narrowed policies (every non-accountant branch kept verbatim)
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS "students accountant read" ON public.students;
DROP POLICY IF EXISTS "students accountant granted read" ON public.students;
CREATE POLICY "students accountant granted read" ON public.students
  FOR SELECT TO authenticated
  USING (public.fn_accountant_reads_student_rows(tenant_id, property_id));

-- Was: super admin OR self OR HOSTEL_ADMIN OR WARDEN OR ACCOUNTANT (tenant-wide).
DROP POLICY IF EXISTS guardians_select_scoped ON public.guardians;
CREATE POLICY guardians_select_scoped ON public.guardians
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR profile_id = auth.uid()
    OR public.has_tenant_role(auth.uid(), tenant_id, 'HOSTEL_ADMIN'::public.app_role)
    OR public.has_tenant_role(auth.uid(), tenant_id, 'WARDEN'::public.app_role)
    OR public.fn_accountant_reads_guardian(id)
  );

-- Was: super admin OR has_any_tenant_role (any active role incl. ACCOUNTANT / STUDENT / PARENT) OR own
-- student OR own guardian row. Now tenant-wide reads are for Hostel Admins / Wardens only (unrevoked).
DROP POLICY IF EXISTS student_guardians_select_scoped ON public.student_guardians;
CREATE POLICY student_guardians_select_scoped ON public.student_guardians
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR public.fn_has_non_accountant_tenant_role(tenant_id)
    OR public.fn_accountant_reads_student_link(student_id)
    OR public.is_own_student(auth.uid(), student_id)
    OR EXISTS (SELECT 1 FROM public.guardians g
                WHERE g.id = student_guardians.guardian_id AND g.profile_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 3. Finance identity RPCs (authenticated, SECURITY DEFINER)
-- ---------------------------------------------------------------------------

-- Labels for students already on screen (invoices, payments, refunds, deposit ledger, receipts, aging).
-- Ids the caller may not see are silently left out (the row shows a generic "Student" label), exactly
-- like an RLS-hidden embed. Archived (soft-deleted) students are included: finance history refers to them.
CREATE OR REPLACE FUNCTION public.fn_student_finance_labels(p_student_ids uuid[])
RETURNS TABLE (
  student_id uuid,
  tenant_id uuid,
  property_id uuid,
  full_name text,
  admission_number text,
  status text,
  is_archived boolean,
  archived_at timestamptz,
  has_portal_account boolean,
  allocation_id uuid,
  allocation_status text,
  start_date date,
  end_date date,
  room_number text,
  bed_code text,
  fee_plan_id uuid,
  rent_snapshot_paise bigint,
  deposit_snapshot_paise bigint,
  has_open_allocation boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF p_student_ids IS NULL OR cardinality(p_student_ids) = 0 THEN
    RETURN;
  END IF;
  IF cardinality(p_student_ids) > 500 THEN
    RAISE EXCEPTION 'Ask for at most 500 students at a time' USING ERRCODE = '22023', HINT = 'TOO_MANY_IDS';
  END IF;

  RETURN QUERY
  SELECT s.id, s.tenant_id, s.property_id, s.full_name, s.admission_number, s.status,
         s.deleted_at IS NOT NULL, s.deleted_at, s.profile_id IS NOT NULL,
         st.id, st.status, st.start_date, st.end_date, st.room_number, st.code,
         st.fee_plan_id, st.rent_snapshot_paise, st.deposit_snapshot_paise,
         COALESCE(st.status = ANY (ARRAY['PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN',
                                         'MOVE_OUT_INSPECTION']), false)
    FROM public.students s
    LEFT JOIN LATERAL (
      SELECT a.id, a.status, a.start_date, COALESCE(a.actual_end_date, a.expected_end_date) AS end_date,
             a.fee_plan_id, a.rent_snapshot_paise, a.deposit_snapshot_paise, r.room_number, b.code
        FROM public.allocations a
        LEFT JOIN public.rooms r ON r.id = a.room_id
        LEFT JOIN public.beds b ON b.id = a.bed_id
       WHERE a.student_id = s.id AND a.deleted_at IS NULL
       ORDER BY (a.status = ANY (ARRAY['PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN',
                                       'MOVE_OUT_INSPECTION'])) DESC,
                a.created_at DESC, a.id
       LIMIT 1
    ) st ON true
   WHERE s.id = ANY (p_student_ids)
     AND public.fn_student_finance_access(v_uid, s.tenant_id, s.property_id);
END
$$;

REVOKE ALL ON FUNCTION public.fn_student_finance_labels(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_student_finance_labels(uuid[]) TO authenticated, service_role;

-- One property's students for the finance Students list (web accountant Students tab, mobile accountant
-- Students tab). Search: name or admission number only. Filters: ALL (live), DUES (live, owes on a
-- readable invoice; needs invoices_view), APPLICANT, VERIFIED, ACTIVE, NOTICE_GIVEN, MOVED_OUT, REJECTED,
-- ARCHIVED. Sort: NAME (A-Z) or RECENT (newest first). total_count = rows matching before paging.
CREATE OR REPLACE FUNCTION public.fn_student_finance_directory(
  p_property_id uuid,
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'ALL',
  p_sort text DEFAULT 'NAME',
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 25
)
RETURNS TABLE (
  student_id uuid,
  tenant_id uuid,
  property_id uuid,
  full_name text,
  admission_number text,
  status text,
  is_archived boolean,
  archived_at timestamptz,
  has_portal_account boolean,
  allocation_id uuid,
  allocation_status text,
  start_date date,
  end_date date,
  room_number text,
  bed_code text,
  fee_plan_id uuid,
  rent_snapshot_paise bigint,
  deposit_snapshot_paise bigint,
  has_open_allocation boolean,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_filter text := upper(btrim(COALESCE(p_filter, 'ALL')));
  v_sort text := upper(btrim(COALESCE(p_sort, 'NAME')));
  v_q text := NULLIF(left(btrim(COALESCE(p_search, '')), 80), '');
  v_pattern text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  IF v_filter NOT IN ('ALL', 'DUES', 'APPLICANT', 'VERIFIED', 'ACTIVE', 'NOTICE_GIVEN', 'MOVED_OUT',
                      'REJECTED', 'ARCHIVED') THEN
    RAISE EXCEPTION 'Unknown student filter' USING ERRCODE = '22023', HINT = 'INVALID_FILTER';
  END IF;
  IF v_sort NOT IN ('NAME', 'RECENT') THEN
    RAISE EXCEPTION 'Unknown sort order' USING ERRCODE = '22023', HINT = 'INVALID_SORT';
  END IF;

  SELECT p.tenant_id INTO v_tenant FROM public.properties p
   WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  -- Same answer for "no such property" and "not yours", so ids cannot be probed.
  IF v_tenant IS NULL OR NOT public.fn_student_finance_access(v_uid, v_tenant, p_property_id) THEN
    RAISE EXCEPTION 'You do not have access to this property''s students'
      USING ERRCODE = '42501', HINT = 'STUDENT_DIRECTORY_FORBIDDEN';
  END IF;
  IF v_filter = 'DUES' AND NOT public.can_view_invoices(v_uid, v_tenant, p_property_id) THEN
    RAISE EXCEPTION 'You do not have permission to view invoices' USING ERRCODE = '42501',
      HINT = 'INVOICES_VIEW_FORBIDDEN';
  END IF;

  IF v_q IS NOT NULL THEN
    v_pattern := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  RETURN QUERY
  SELECT s.id, s.tenant_id, s.property_id, s.full_name, s.admission_number, s.status,
         s.deleted_at IS NOT NULL, s.deleted_at, s.profile_id IS NOT NULL,
         st.id, st.status, st.start_date, st.end_date, st.room_number, st.code,
         st.fee_plan_id, st.rent_snapshot_paise, st.deposit_snapshot_paise,
         COALESCE(st.status = ANY (ARRAY['PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN',
                                         'MOVE_OUT_INSPECTION']), false),
         count(*) OVER ()
    FROM public.students s
    LEFT JOIN LATERAL (
      SELECT a.id, a.status, a.start_date, COALESCE(a.actual_end_date, a.expected_end_date) AS end_date,
             a.fee_plan_id, a.rent_snapshot_paise, a.deposit_snapshot_paise, r.room_number, b.code
        FROM public.allocations a
        LEFT JOIN public.rooms r ON r.id = a.room_id
        LEFT JOIN public.beds b ON b.id = a.bed_id
       WHERE a.student_id = s.id AND a.deleted_at IS NULL
       ORDER BY (a.status = ANY (ARRAY['PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN',
                                       'MOVE_OUT_INSPECTION'])) DESC,
                a.created_at DESC, a.id
       LIMIT 1
    ) st ON true
   WHERE s.tenant_id = v_tenant
     AND s.property_id = p_property_id
     AND CASE WHEN v_filter = 'ARCHIVED' THEN s.deleted_at IS NOT NULL ELSE s.deleted_at IS NULL END
     AND (v_filter IN ('ALL', 'DUES', 'ARCHIVED') OR s.status = v_filter)
     AND (v_filter <> 'DUES' OR EXISTS (
           SELECT 1 FROM public.invoices i
            WHERE i.student_id = s.id AND i.property_id = s.property_id AND i.deleted_at IS NULL
              AND i.status IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'PARTIALLY_REFUNDED')
              AND i.balance_paise > 0))
     AND (v_pattern IS NULL OR s.full_name ILIKE v_pattern OR s.admission_number ILIKE v_pattern)
   ORDER BY
     CASE WHEN v_sort = 'NAME' THEN s.full_name END ASC,
     CASE WHEN v_sort = 'RECENT' THEN s.created_at END DESC,
     s.id
   LIMIT v_limit OFFSET v_offset;
END
$$;

REVOKE ALL ON FUNCTION public.fn_student_finance_directory(uuid, text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_student_finance_directory(uuid, text, text, text, integer, integer)
  TO authenticated, service_role;

-- Filter-chip counts for the same list. owes_dues is null without invoices_view.
CREATE OR REPLACE FUNCTION public.fn_student_finance_counts(p_property_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_out jsonb;
  v_dues bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;
  SELECT p.tenant_id INTO v_tenant FROM public.properties p
   WHERE p.id = p_property_id AND p.deleted_at IS NULL;
  IF v_tenant IS NULL OR NOT public.fn_student_finance_access(v_uid, v_tenant, p_property_id) THEN
    RAISE EXCEPTION 'You do not have access to this property''s students'
      USING ERRCODE = '42501', HINT = 'STUDENT_DIRECTORY_FORBIDDEN';
  END IF;

  SELECT jsonb_build_object(
           'total',        count(*) FILTER (WHERE s.deleted_at IS NULL),
           'applicant',    count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'APPLICANT'),
           'verified',     count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'VERIFIED'),
           'active',       count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'ACTIVE'),
           'notice_given', count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'NOTICE_GIVEN'),
           'moved_out',    count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'MOVED_OUT'),
           'rejected',     count(*) FILTER (WHERE s.deleted_at IS NULL AND s.status = 'REJECTED'),
           'archived',     count(*) FILTER (WHERE s.deleted_at IS NOT NULL))
    INTO v_out
    FROM public.students s
   WHERE s.tenant_id = v_tenant AND s.property_id = p_property_id;

  IF public.can_view_invoices(v_uid, v_tenant, p_property_id) THEN
    SELECT count(*) INTO v_dues
      FROM public.students s
     WHERE s.tenant_id = v_tenant AND s.property_id = p_property_id AND s.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM public.invoices i
                    WHERE i.student_id = s.id AND i.property_id = s.property_id AND i.deleted_at IS NULL
                      AND i.status IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'PARTIALLY_REFUNDED')
                      AND i.balance_paise > 0);
    v_out := v_out || jsonb_build_object('owes_dues', v_dues);
  ELSE
    v_out := v_out || jsonb_build_object('owes_dues', NULL);
  END IF;
  RETURN v_out;
END
$$;

REVOKE ALL ON FUNCTION public.fn_student_finance_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_student_finance_counts(uuid) TO authenticated, service_role;

-- Scalar name for SQL consumers that run as the caller (fn_aging_invoices). Null when not allowed.
CREATE OR REPLACE FUNCTION public.fn_student_finance_name(p_student_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.full_name FROM public.students s
   WHERE s.id = p_student_id
     AND public.fn_student_finance_access(auth.uid(), s.tenant_id, s.property_id)
$$;

REVOKE ALL ON FUNCTION public.fn_student_finance_name(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_student_finance_name(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Consumers that read students through the caller's RLS
-- ---------------------------------------------------------------------------

-- fn_aging_invoices: only the student-name join changes.
CREATE OR REPLACE FUNCTION public.fn_aging_invoices(p_property_id uuid, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS TABLE(id uuid, invoice_number text, student_name text, due_date date, days_overdue integer, aging_bucket text, balance_paise bigint, status text, total_count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT v.id, v.invoice_number, public.fn_student_finance_name(v.student_id), v.due_date, v.days_overdue,
         v.aging_bucket, v.balance_paise::bigint, v.status,
         count(*) OVER () AS total_count
    FROM public.v_invoice_aging v
   WHERE v.property_id = p_property_id AND v.aging_bucket <> 'paid'
   ORDER BY v.days_overdue DESC, v.id
   LIMIT greatest(p_limit, 1) OFFSET greatest(p_offset, 0);
$function$;

REVOKE ALL ON FUNCTION public.fn_aging_invoices(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_aging_invoices(uuid, integer, integer) TO authenticated;

-- fn_add_student_charge: the student is resolved through fn_student_finance_labels instead of the
-- caller's students RLS (only id / tenant_id / property_id were ever used). Everything else verbatim.
CREATE OR REPLACE FUNCTION public.fn_add_student_charge(p_student_id uuid, p_amount_paise bigint, p_due_date date, p_note text, p_payment_amount_paise bigint DEFAULT NULL::bigint, p_payment_mode text DEFAULT NULL::text, p_payment_reference text DEFAULT NULL::text, p_cheque_date date DEFAULT NULL::date, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_student public.students%ROWTYPE;
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_pay_amount bigint := NULLIF(p_payment_amount_paise, 0);
  v_mode text := upper(NULLIF(btrim(coalesce(p_payment_mode, '')), ''));
  v_ref text := NULLIF(btrim(coalesce(p_payment_reference, '')), '');
  v_alloc_id uuid;
  v_invoice_id uuid;
  v_invoice_number text;
  v_pay public.payments;
  v_replay jsonb;
  v_constraint text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_amount_paise IS NULL OR p_amount_paise < 1 OR p_amount_paise > 1000000000 THEN
    RAISE EXCEPTION 'Amount due must be between ₹0.01 and ₹1,00,00,000' USING ERRCODE = '22023';
  END IF;
  IF p_due_date IS NULL THEN
    RAISE EXCEPTION 'Choose a due date for the charge' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND char_length(v_note) > 200 THEN
    RAISE EXCEPTION 'Note must be 200 characters or fewer' USING ERRCODE = '22023';
  END IF;

  IF v_pay_amount IS NOT NULL THEN
    IF v_pay_amount < 0 OR v_pay_amount > p_amount_paise THEN
      RAISE EXCEPTION 'Amount received can''t be more than the amount due' USING ERRCODE = '22023';
    END IF;
    IF v_mode IS NULL OR v_mode NOT IN ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER') THEN
      RAISE EXCEPTION 'Choose a payment method (cash, UPI, bank transfer, cheque or other)' USING ERRCODE = '22023';
    END IF;
    IF v_mode IN ('UPI', 'BANK_TRANSFER', 'CHEQUE') AND v_ref IS NULL THEN
      RAISE EXCEPTION '%', CASE WHEN v_mode = 'CHEQUE' THEN 'Enter the cheque number'
                                ELSE 'Enter the transaction / UTR reference' END
        USING ERRCODE = '22023';
    END IF;
    IF v_ref IS NOT NULL AND char_length(v_ref) > 120 THEN
      RAISE EXCEPTION 'Payment reference must be 120 characters or fewer' USING ERRCODE = '22023';
    END IF;
    IF v_mode = 'CHEQUE' AND p_cheque_date IS NULL THEN
      RAISE EXCEPTION 'Enter the cheque date' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- B25: resolved through the finance identity (staff of the student's property only), not the caller's
  -- students RLS, which no longer shows finance-only accountants any student row. Another tenant's or
  -- property's student, or an archived one, is simply not found, as before.
  SELECT l.student_id, l.tenant_id, l.property_id
    INTO v_student.id, v_student.tenant_id, v_student.property_id
    FROM public.fn_student_finance_labels(ARRAY[p_student_id]) l
   WHERE NOT l.is_archived;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_create_invoices(v_uid, v_student.tenant_id, v_student.property_id) THEN
    RAISE EXCEPTION 'You do not have permission to add charges for this student' USING ERRCODE = '42501';
  END IF;

  -- Retry of a request that already committed: hand back the original result.
  IF p_request_id IS NOT NULL THEN
    v_replay := public.fn_student_charge_replay(v_student.tenant_id, p_request_id);
    IF v_replay IS NOT NULL THEN
      IF (v_replay ->> 'student_id')::uuid IS DISTINCT FROM v_student.id THEN
        RAISE EXCEPTION 'This charge request was already used for another student' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object(
        'invoice_id', v_replay -> 'invoice_id',
        'invoice_number', v_replay -> 'invoice_number',
        'payment_id', v_replay -> 'payment_id',
        'payment_number', v_replay -> 'payment_number',
        'student_id', v_replay -> 'student_id',
        'replayed', true
      );
    END IF;
  END IF;

  IF v_pay_amount IS NOT NULL
     AND NOT public.can_create_payments(v_uid, v_student.tenant_id, v_student.property_id) THEN
    RAISE EXCEPTION 'You do not have permission to record payments for this student' USING ERRCODE = '42501';
  END IF;

  v_alloc_id := public.fn_student_open_allocation_id(v_student.id);

  BEGIN
    INSERT INTO public.invoices (
      tenant_id, property_id, student_id, allocation_id, fee_plan_id,
      billing_period_start, billing_period_end, invoice_number, issue_date, due_date, status,
      subtotal_paise, discount_paise, tax_paise, late_fee_paise, total_paise,
      paid_paise, refunded_paise, balance_paise, notes, issued_at, created_by, client_request_id
    ) VALUES (
      v_student.tenant_id, v_student.property_id, v_student.id, v_alloc_id, NULL,
      NULL, NULL, '', current_date, p_due_date, 'ISSUED',
      p_amount_paise, 0, 0, 0, p_amount_paise,
      0, 0, p_amount_paise, 'Opening dues' || coalesce(': ' || v_note, ''), now(), v_uid, p_request_id
    ) RETURNING id, invoice_number INTO v_invoice_id, v_invoice_number;
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent retry with the same request id committed first.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IS DISTINCT FROM 'uniq_invoices_tenant_client_request' THEN
      RAISE;
    END IF;
    v_replay := public.fn_student_charge_replay(v_student.tenant_id, p_request_id);
    IF v_replay IS NULL THEN
      RAISE;
    END IF;
    IF (v_replay ->> 'student_id')::uuid IS DISTINCT FROM v_student.id THEN
      RAISE EXCEPTION 'This charge request was already used for another student' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'invoice_id', v_replay -> 'invoice_id',
      'invoice_number', v_replay -> 'invoice_number',
      'payment_id', v_replay -> 'payment_id',
      'payment_number', v_replay -> 'payment_number',
      'student_id', v_replay -> 'student_id',
      'replayed', true
    );
  END;

  IF v_pay_amount IS NOT NULL THEN
    SELECT * INTO v_pay FROM public.record_manual_payment(
      v_invoice_id, v_mode, v_pay_amount, v_ref,
      CASE WHEN v_mode = 'CHEQUE' THEN p_cheque_date END,
      'Recorded with opening dues'
    );
  END IF;

  RETURN jsonb_build_object(
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'payment_id', v_pay.id,
    'payment_number', v_pay.payment_number,
    'student_id', v_student.id,
    'replayed', false
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_add_student_charge(uuid, bigint, date, text, bigint, text, text, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_add_student_charge(uuid, bigint, date, text, bigint, text, text, date, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Capability
-- ---------------------------------------------------------------------------
INSERT INTO public.backend_capabilities (key) VALUES ('B25') ON CONFLICT DO NOTHING;
