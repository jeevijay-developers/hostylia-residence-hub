-- =============================================================================
-- B11 (Mobile v2 backend contract): fn_update_student_details, fn_update_guardian_details.
--
-- Ports the staff edit paths that web runs as server functions (RLS client + service-role audit row):
--   * fn_update_student_details  <- the student half of updateStudentDetails
--     (src/lib/student-admin.functions.ts) plus the warden block-scope rule of updateStudentProfile
--     (src/lib/student.functions.ts). The primary-guardian half stays web-only (plan section 9).
--   * fn_update_guardian_details <- updateGuardianDetails + updateGuardianPhone
--     (src/lib/guardian.functions.ts).
--
-- Both: E.164 phone normalisation (web normalizeIndianPhone), uniqueness checks that exclude the
-- row being edited, an audit_logs row with only the changed fields (none when nothing changed;
-- audit_logs has no client INSERT policy, this SECURITY DEFINER function writes it), and a row lock.
--
-- Authorization (contract, property-scoped):
--   student : is_hostel_admin(uid, tenant, property)
--             OR (can_edit_students(uid, tenant, property)
--                 AND warden_can_write_scope(uid, tenant, property, <block of open allocation | NULL>))
--   guardian: is_hostel_admin(uid, tenant, student.property_id)
--             OR warden_can_write_scope(uid, tenant, student.property_id, NULL)
--             AND the same test passes for the property of EVERY live student_guardians link of the
--             guardian (GUARDIAN_SCOPE_FORBIDDEN otherwise; stricter than web, which checks only the
--             student being viewed). Phone changes keep their before/after values in audit_logs.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helper: web normalizeIndianPhone. Blank -> NULL. "+..." kept as typed; a bare 10 digits gets +91;
-- any other digit string gets "+". Callers validate the result against ^\+[1-9][0-9]{7,14}$.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_e164_phone(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v text := btrim(coalesce(p_phone, ''));
  v_digits text;
BEGIN
  IF v = '' THEN
    RETURN NULL;
  END IF;
  IF left(v, 1) = '+' THEN
    RETURN v;
  END IF;
  v_digits := regexp_replace(v, '\D', '', 'g');
  IF char_length(v_digits) = 10 THEN
    RETURN '+91' || v_digits;
  END IF;
  RETURN '+' || v_digits;
END $$;

REVOKE ALL ON FUNCTION public.fn_normalize_e164_phone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_normalize_e164_phone(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- fn_update_student_details (full replace: every field is sent; null / blank clears an optional
-- field; p_admission_number null / blank keeps the current value, otherwise it is uppercased).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_update_student_details(
  p_student_id uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_date_of_birth date,
  p_gender text,
  p_academic_institute text,
  p_course_name text,
  p_academic_year text,
  p_admission_number text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.students%ROWTYPE;
  v_block uuid;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := public.fn_normalize_e164_phone(p_phone);
  v_email text := NULLIF(btrim(coalesce(p_email, '')), '');
  v_gender text := NULLIF(upper(btrim(coalesce(p_gender, ''))), '');
  v_institute text := NULLIF(btrim(coalesce(p_academic_institute, '')), '');
  v_course text := NULLIF(btrim(coalesce(p_course_name, '')), '');
  v_year text := NULLIF(btrim(coalesce(p_academic_year, '')), '');
  v_admission_in text := NULLIF(upper(btrim(coalesce(p_admission_number, ''))), '');
  v_admission text;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed text[] := ARRAY[]::text[];
  v_constraint text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  SELECT * INTO s FROM public.students WHERE id = p_student_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found' USING ERRCODE = 'P0002', HINT = 'STUDENT_NOT_FOUND';
  END IF;

  -- Block of the student's current (open) allocation; NULL when unplaced, which a block-scoped
  -- warden then cannot write (warden_can_write_scope), same as web updateStudentProfile.
  SELECT a.block_id INTO v_block
    FROM public.allocations a
   WHERE a.student_id = s.id AND a.deleted_at IS NULL
     AND a.status IN ('PENDING_AGREEMENT', 'PENDING_PAYMENT', 'ACTIVE', 'NOTICE_GIVEN', 'MOVE_OUT_INSPECTION')
   ORDER BY a.created_at DESC
   LIMIT 1;

  IF NOT (
    public.is_hostel_admin(v_uid, s.tenant_id, s.property_id)
    OR (public.can_edit_students(v_uid, s.tenant_id, s.property_id)
        AND public.warden_can_write_scope(v_uid, s.tenant_id, s.property_id, v_block))
  ) THEN
    RAISE EXCEPTION 'You don''t have permission to edit this student'
      USING ERRCODE = '42501', HINT = 'STUDENT_EDIT_FORBIDDEN';
  END IF;

  IF s.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This student is archived and can''t be changed'
      USING ERRCODE = '23514', HINT = 'STUDENT_ARCHIVED';
  END IF;

  -- ---- validation ----
  IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
    RAISE EXCEPTION 'Enter the student''s full name (2 to 120 characters)'
      USING ERRCODE = '22023', HINT = 'NAME_INVALID';
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Enter a valid phone number in international format (e.g. +919876543210)'
      USING ERRCODE = '22023', HINT = 'PHONE_INVALID';
  END IF;
  IF v_email IS NOT NULL AND (char_length(v_email) > 255 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023', HINT = 'EMAIL_INVALID';
  END IF;
  IF v_gender IS NOT NULL AND v_gender NOT IN ('MALE', 'FEMALE', 'OTHER') THEN
    RAISE EXCEPTION 'Gender must be MALE, FEMALE or OTHER' USING ERRCODE = '22023', HINT = 'GENDER_INVALID';
  END IF;
  IF char_length(coalesce(v_institute, '')) > 160 OR char_length(coalesce(v_course, '')) > 160 THEN
    RAISE EXCEPTION 'Institute and course can be at most 160 characters'
      USING ERRCODE = '22023', HINT = 'TEXT_TOO_LONG';
  END IF;
  IF char_length(coalesce(v_year, '')) > 40 THEN
    RAISE EXCEPTION 'Academic year can be at most 40 characters'
      USING ERRCODE = '22023', HINT = 'TEXT_TOO_LONG';
  END IF;
  -- Same rule as the web admissionNumberField.
  IF v_admission_in IS NOT NULL
     AND (char_length(v_admission_in) > 40 OR v_admission_in !~ '^[A-Z0-9][A-Z0-9/_.-]*$') THEN
    RAISE EXCEPTION 'Use letters, digits and - / _ . only, starting with a letter or digit (at most 40)'
      USING ERRCODE = '22023', HINT = 'ADMISSION_NUMBER_INVALID';
  END IF;
  -- Blank keeps the current ID: an admission ID is never removed, only replaced.
  v_admission := coalesce(v_admission_in, s.admission_number);

  -- ---- uniqueness (excluding this student) ----
  IF v_phone IS NOT NULL
     AND public.normalize_phone(v_phone) IS DISTINCT FROM public.normalize_phone(s.phone)
     AND EXISTS (
       SELECT 1 FROM public.students o
        WHERE o.tenant_id = s.tenant_id AND o.id <> s.id AND o.deleted_at IS NULL
          AND public.normalize_phone(o.phone) = public.normalize_phone(v_phone)
     ) THEN
    RAISE EXCEPTION 'Another student already uses this phone number'
      USING ERRCODE = '23505', HINT = 'STUDENT_PHONE_TAKEN';
  END IF;
  IF v_email IS NOT NULL
     AND lower(v_email) IS DISTINCT FROM lower(btrim(coalesce(s.email::text, '')))
     AND EXISTS (
       SELECT 1 FROM public.students o
        WHERE o.tenant_id = s.tenant_id AND o.id <> s.id AND o.deleted_at IS NULL
          AND lower(btrim(o.email::text)) = lower(v_email)
     ) THEN
    RAISE EXCEPTION 'Another student already uses this email address'
      USING ERRCODE = '23505', HINT = 'STUDENT_EMAIL_TAKEN';
  END IF;
  IF v_admission IS DISTINCT FROM s.admission_number
     AND EXISTS (
       SELECT 1 FROM public.students o
        WHERE o.property_id = s.property_id AND o.id <> s.id AND o.deleted_at IS NULL
          AND o.admission_number = v_admission
     ) THEN
    RAISE EXCEPTION 'That admission ID is already used by another student in this property'
      USING ERRCODE = '23505', HINT = 'ADMISSION_NUMBER_TAKEN';
  END IF;

  -- ---- diff ----
  IF v_name IS DISTINCT FROM s.full_name THEN
    v_changed := array_append(v_changed, 'full_name');
    v_before := v_before || jsonb_build_object('full_name', s.full_name);
    v_after := v_after || jsonb_build_object('full_name', v_name);
  END IF;
  IF v_admission IS DISTINCT FROM s.admission_number THEN
    v_changed := array_append(v_changed, 'admission_number');
    v_before := v_before || jsonb_build_object('admission_number', s.admission_number);
    v_after := v_after || jsonb_build_object('admission_number', v_admission);
  END IF;
  IF v_phone IS DISTINCT FROM s.phone THEN
    v_changed := array_append(v_changed, 'phone');
    v_before := v_before || jsonb_build_object('phone', s.phone);
    v_after := v_after || jsonb_build_object('phone', v_phone);
  END IF;
  IF v_email IS DISTINCT FROM s.email::text THEN
    v_changed := array_append(v_changed, 'email');
    v_before := v_before || jsonb_build_object('email', s.email::text);
    v_after := v_after || jsonb_build_object('email', v_email);
  END IF;
  IF p_date_of_birth IS DISTINCT FROM s.date_of_birth THEN
    v_changed := array_append(v_changed, 'date_of_birth');
    v_before := v_before || jsonb_build_object('date_of_birth', s.date_of_birth);
    v_after := v_after || jsonb_build_object('date_of_birth', p_date_of_birth);
  END IF;
  IF v_gender IS DISTINCT FROM s.gender THEN
    v_changed := array_append(v_changed, 'gender');
    v_before := v_before || jsonb_build_object('gender', s.gender);
    v_after := v_after || jsonb_build_object('gender', v_gender);
  END IF;
  IF v_institute IS DISTINCT FROM s.academic_institute THEN
    v_changed := array_append(v_changed, 'academic_institute');
    v_before := v_before || jsonb_build_object('academic_institute', s.academic_institute);
    v_after := v_after || jsonb_build_object('academic_institute', v_institute);
  END IF;
  IF v_course IS DISTINCT FROM s.course_name THEN
    v_changed := array_append(v_changed, 'course_name');
    v_before := v_before || jsonb_build_object('course_name', s.course_name);
    v_after := v_after || jsonb_build_object('course_name', v_course);
  END IF;
  IF v_year IS DISTINCT FROM s.academic_year THEN
    v_changed := array_append(v_changed, 'academic_year');
    v_before := v_before || jsonb_build_object('academic_year', s.academic_year);
    v_after := v_after || jsonb_build_object('academic_year', v_year);
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN jsonb_build_object('student_id', s.id, 'changed', '[]'::jsonb);
  END IF;

  BEGIN
    UPDATE public.students
       SET full_name = v_name,
           admission_number = v_admission,
           phone = v_phone,
           email = v_email,
           date_of_birth = p_date_of_birth,
           gender = v_gender,
           academic_institute = v_institute,
           course_name = v_course,
           academic_year = v_year
     WHERE id = s.id;
  EXCEPTION WHEN unique_violation THEN
    -- Concurrency backstop: fn_students_identity_unique_guard / uniq_students_property_admission_active.
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint = 'students_tenant_phone_unique' THEN
      RAISE EXCEPTION 'Another student already uses this phone number'
        USING ERRCODE = '23505', HINT = 'STUDENT_PHONE_TAKEN';
    ELSIF v_constraint = 'students_tenant_email_unique' THEN
      RAISE EXCEPTION 'Another student already uses this email address'
        USING ERRCODE = '23505', HINT = 'STUDENT_EMAIL_TAKEN';
    ELSIF v_constraint = 'uniq_students_property_admission_active' THEN
      RAISE EXCEPTION 'That admission ID is already used by another student in this property'
        USING ERRCODE = '23505', HINT = 'ADMISSION_NUMBER_TAKEN';
    END IF;
    RAISE;
  END;

  INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id,
                                 before_data, after_data, metadata)
  VALUES (s.tenant_id, s.property_id, v_uid, 'STUDENT_PROFILE_UPDATED', 'students', s.id,
          v_before, v_after, jsonb_build_object('channel', 'mobile'));

  RETURN jsonb_build_object('student_id', s.id, 'changed', to_jsonb(v_changed));
END $$;

REVOKE ALL ON FUNCTION public.fn_update_student_details(uuid, text, text, text, date, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_update_student_details(uuid, text, text, text, date, text, text, text, text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- fn_update_guardian_details (full replace of the guardian's own fields; p_relationship null keeps
-- the link's relationship). Creating or linking a primary guardian stays web-only.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_update_guardian_details(
  p_student_id uuid,
  p_guardian_id uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_occupation text,
  p_address jsonb,
  p_relationship text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  s public.students%ROWTYPE;
  g public.guardians%ROWTYPE;
  v_link_id uuid;
  v_link_relationship text;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := public.fn_normalize_e164_phone(p_phone);
  v_email text := NULLIF(btrim(coalesce(p_email, '')), '');
  v_occupation text := NULLIF(btrim(coalesce(p_occupation, '')), '');
  v_relationship text := NULLIF(btrim(coalesce(p_relationship, '')), '');
  v_address jsonb;
  v_key text;
  v_val jsonb;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed text[] := ARRAY[]::text[];
  v_warnings text[] := ARRAY[]::text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  SELECT * INTO s FROM public.students WHERE id = p_student_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student not found' USING ERRCODE = 'P0002', HINT = 'STUDENT_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_hostel_admin(v_uid, s.tenant_id, s.property_id)
    OR public.warden_can_write_scope(v_uid, s.tenant_id, s.property_id, NULL)
  ) THEN
    RAISE EXCEPTION 'You don''t have permission to edit this guardian''s details'
      USING ERRCODE = '42501', HINT = 'GUARDIAN_EDIT_FORBIDDEN';
  END IF;

  SELECT sg.id, sg.relationship INTO v_link_id, v_link_relationship
    FROM public.student_guardians sg
   WHERE sg.student_id = s.id AND sg.guardian_id = p_guardian_id
     AND sg.tenant_id = s.tenant_id AND sg.unlinked_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guardian is not linked to this student'
      USING ERRCODE = 'P0002', HINT = 'GUARDIAN_NOT_LINKED';
  END IF;

  SELECT * INTO g FROM public.guardians
   WHERE id = p_guardian_id AND tenant_id = s.tenant_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Guardian is not linked to this student'
      USING ERRCODE = 'P0002', HINT = 'GUARDIAN_NOT_LINKED';
  END IF;

  -- Guardians are tenant-scoped and can be linked to students in several properties. Editing the
  -- guardian row (phone above all: fn_post_login_link auto-links a parent by verified phone) affects
  -- every one of those links, so the caller must be able to write EVERY live link's property, not only
  -- this student's. Otherwise a warden of property A could repoint the login phone of a parent of a
  -- student in property B.
  IF EXISTS (
    SELECT 1
      FROM public.student_guardians sg2
      JOIN public.students s2 ON s2.id = sg2.student_id
     WHERE sg2.guardian_id = g.id
       AND sg2.tenant_id = s.tenant_id
       AND sg2.unlinked_at IS NULL
       AND NOT (
         public.is_hostel_admin(v_uid, s2.tenant_id, s2.property_id)
         OR public.warden_can_write_scope(v_uid, s2.tenant_id, s2.property_id, NULL)
       )
  ) THEN
    RAISE EXCEPTION 'This guardian is also linked to a student outside your properties. Ask a hostel admin to edit them.'
      USING ERRCODE = '42501', HINT = 'GUARDIAN_SCOPE_FORBIDDEN';
  END IF;

  -- ---- validation ----
  IF char_length(v_name) < 2 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'Enter the guardian''s name (2 to 80 characters)'
      USING ERRCODE = '22023', HINT = 'NAME_INVALID';
  END IF;
  IF v_phone IS NULL OR v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'Enter a valid phone number in international format (e.g. +919876543210)'
      USING ERRCODE = '22023', HINT = 'PHONE_INVALID';
  END IF;
  IF v_email IS NOT NULL AND (char_length(v_email) > 255 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023', HINT = 'EMAIL_INVALID';
  END IF;
  IF char_length(coalesce(v_occupation, '')) > 120 THEN
    RAISE EXCEPTION 'Occupation can be at most 120 characters'
      USING ERRCODE = '22023', HINT = 'TEXT_TOO_LONG';
  END IF;
  IF p_relationship IS NOT NULL
     AND (v_relationship IS NULL OR char_length(v_relationship) < 2 OR char_length(v_relationship) > 60) THEN
    RAISE EXCEPTION 'Enter the relationship (2 to 60 characters, e.g. Father, Mother, Guardian)'
      USING ERRCODE = '22023', HINT = 'RELATIONSHIP_INVALID';
  END IF;

  -- Address: only line1 / city / state / pincode, string (or null) values; stored trimmed.
  IF p_address IS NULL OR jsonb_typeof(p_address) = 'null' THEN
    v_address := NULL;
  ELSIF jsonb_typeof(p_address) <> 'object' THEN
    RAISE EXCEPTION 'Address must be an object with line1, city, state and pincode'
      USING ERRCODE = '22023', HINT = 'ADDRESS_INVALID';
  ELSE
    v_address := '{}'::jsonb;
    FOR v_key, v_val IN SELECT key, value FROM jsonb_each(p_address) LOOP
      IF v_key NOT IN ('line1', 'city', 'state', 'pincode')
         OR jsonb_typeof(v_val) NOT IN ('string', 'null') THEN
        RAISE EXCEPTION 'Address must be an object with line1, city, state and pincode'
          USING ERRCODE = '22023', HINT = 'ADDRESS_INVALID';
      END IF;
      v_address := v_address || jsonb_build_object(v_key, btrim(coalesce(v_val #>> '{}', '')));
    END LOOP;
    IF char_length(coalesce(v_address ->> 'line1', '')) > 200
       OR char_length(coalesce(v_address ->> 'city', '')) > 80
       OR char_length(coalesce(v_address ->> 'state', '')) > 80
       OR coalesce(v_address ->> 'pincode', '') !~ '^([0-9]{6})?$' THEN
      RAISE EXCEPTION 'Check the address: line 1 up to 200, city and state up to 80 characters, pincode 6 digits'
        USING ERRCODE = '22023', HINT = 'ADDRESS_INVALID';
    END IF;
  END IF;

  -- ---- uniqueness: another live guardian of this tenant on the same number ----
  IF public.normalize_phone(v_phone) IS DISTINCT FROM public.normalize_phone(g.phone)
     AND EXISTS (
       SELECT 1 FROM public.guardians o
        WHERE o.tenant_id = g.tenant_id AND o.id <> g.id AND o.deleted_at IS NULL
          AND public.normalize_phone(o.phone) = public.normalize_phone(v_phone)
     ) THEN
    RAISE EXCEPTION 'Another guardian already uses this number. Link that guardian instead (web).'
      USING ERRCODE = '23505', HINT = 'GUARDIAN_PHONE_TAKEN';
  END IF;

  -- ---- diff ----
  IF v_name IS DISTINCT FROM g.full_name THEN
    v_changed := array_append(v_changed, 'full_name');
    v_before := v_before || jsonb_build_object('full_name', g.full_name);
    v_after := v_after || jsonb_build_object('full_name', v_name);
  END IF;
  IF v_phone IS DISTINCT FROM g.phone THEN
    v_changed := array_append(v_changed, 'phone');
    v_before := v_before || jsonb_build_object('phone', g.phone);
    v_after := v_after || jsonb_build_object('phone', v_phone);
    IF g.profile_id IS NOT NULL THEN
      -- The parent's login phone is the auth phone, which this RPC does not change.
      v_warnings := array_append(v_warnings, 'PORTAL_LOGIN_PHONE_UNCHANGED');
    END IF;
  END IF;
  IF v_email IS DISTINCT FROM g.email::text THEN
    v_changed := array_append(v_changed, 'email');
    v_before := v_before || jsonb_build_object('email', g.email::text);
    v_after := v_after || jsonb_build_object('email', v_email);
  END IF;
  IF v_occupation IS DISTINCT FROM g.occupation THEN
    v_changed := array_append(v_changed, 'occupation');
    v_before := v_before || jsonb_build_object('occupation', g.occupation);
    v_after := v_after || jsonb_build_object('occupation', v_occupation);
  END IF;
  IF v_address IS DISTINCT FROM g.address THEN
    v_changed := array_append(v_changed, 'address');
    v_before := v_before || jsonb_build_object('address', g.address);
    v_after := v_after || jsonb_build_object('address', v_address);
  END IF;
  IF v_relationship IS NOT NULL AND v_relationship IS DISTINCT FROM v_link_relationship THEN
    v_changed := array_append(v_changed, 'relationship');
    v_before := v_before || jsonb_build_object('relationship', v_link_relationship);
    v_after := v_after || jsonb_build_object('relationship', v_relationship);
  END IF;

  IF cardinality(v_changed) = 0 THEN
    RETURN jsonb_build_object('guardian_id', g.id, 'changed', '[]'::jsonb, 'warnings', '[]'::jsonb);
  END IF;

  UPDATE public.guardians
     SET full_name = v_name,
         phone = v_phone,
         email = v_email,
         occupation = v_occupation,
         address = v_address
   WHERE id = g.id
     AND (full_name IS DISTINCT FROM v_name
          OR phone IS DISTINCT FROM v_phone
          OR email::text IS DISTINCT FROM v_email
          OR occupation IS DISTINCT FROM v_occupation
          OR address IS DISTINCT FROM v_address);

  IF v_relationship IS NOT NULL AND v_relationship IS DISTINCT FROM v_link_relationship THEN
    UPDATE public.student_guardians SET relationship = v_relationship WHERE id = v_link_id;
  END IF;

  INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id,
                                 before_data, after_data, metadata)
  VALUES (s.tenant_id, s.property_id, v_uid, 'GUARDIAN_DETAILS_UPDATED', 'guardians', g.id,
          v_before, v_after, jsonb_build_object('student_id', s.id, 'channel', 'mobile'));

  RETURN jsonb_build_object('guardian_id', g.id, 'changed', to_jsonb(v_changed),
                            'warnings', to_jsonb(v_warnings));
END $$;

REVOKE ALL ON FUNCTION public.fn_update_guardian_details(uuid, uuid, text, text, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_update_guardian_details(uuid, uuid, text, text, text, text, jsonb, text) TO authenticated, service_role;

INSERT INTO public.backend_capabilities (key) VALUES ('B11') ON CONFLICT DO NOTHING;
