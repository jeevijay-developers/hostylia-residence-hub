-- =============================================================================
-- PRM1 (2026-12-09): one staff permission catalog for the two staff roles, enforced in the database.
-- Runs after the whole 20261208 batch; needs the private.* permission helpers from
-- 20261208092700_private_role_helpers.sql.
--
-- Problem
--   * A Warden and an Accountant could be given each other's permissions. has_finance_permission,
--     has_role_permission and has_operational_permission_property / _scope honoured an explicit `true`
--     for ANY role, so an Accountant could hold students_create / students_edit / students_delete and
--     every Warden operational module, and a Warden could hold every finance key. The Admin > Staff
--     editor offered exactly that ("Warden features (optional)", "Student records Add / Edit / Delete"
--     for an Accountant), which the owner rejected: an Accountant does finance, a Warden runs the hostel.
--   * A Warden's empty bag ("Customize permissions" off) and non-empty bag followed different rules:
--     with ANY key set, every absent key silently turned ON (Notices, Mess, Feedback, Allocations and
--     Rooms writes, refund clearance). Saving one toggle widened access far beyond what was shown.
--   * Nothing validated role_assignments.permissions beyond the global key list, so a crafted request
--     could store any of those keys on any role.
--
-- Fix (decision PRM1, recorded in docs/MEMORY.md)
--   1. private.staff_permission_catalog(): every permission key a WARDEN or ACCOUNTANT can hold and the
--      role's default. It is the database half of the single catalog; the apps mirror it exactly in
--      web src/schemas/staff-permissions.ts and mobile src/features/permissions/staff-catalog.ts.
--        WARDEN     residents (students, allocations, rooms & beds), daily operations (attendance,
--                   complaints, gate passes, gate log, visitors, notices, mess menu, feedback surveys),
--                   refund clearance at move-out, reports, and optional cash collection: "View dues"
--                   (invoices_view) + "Collect" (payments_create), both off by default (owner decision
--                   2026-12-09, "keep wardens' cash collection as an optional toggle"); nothing else
--                   in finance. Defaults = the empty-bag list of 20261026100000 (students
--                   view/add/edit, attendance, complaints, gate passes, visitors, gate log, read-only
--                   allocations / rooms & beds); everything else off.
--        ACCOUNTANT fee plans, invoices, payments (incl. the deposit ledger), refunds, reports.
--                   Defaults = has_finance_permission / has_role_permission(..., 'ACCOUNTANT', ...):
--                   view / add / edit fee plans, invoices and payments, record cash, refunds; every
--                   delete and payments_edit off (they were HOSTEL_ADMIN-default keys); reports off.
--      Read-only student identity for finance work stays implicit for an Accountant (the
--      fn_student_finance_* RPCs of 20261208092200); it is not a permission key.
--   2. One rule for every staff check: HOSTEL_ADMIN always; WARDEN / ACCOUNTANT only for a key in their
--      own catalog, where an explicit boolean wins and an absent key is the role default; any other key
--      or role is denied. The four private helpers keep their signatures (policies and the caller-only
--      public wrappers are untouched); has_role_permission's _default_role argument is now ignored, the
--      catalog says which role holds a key by default. fn_accountant_has_explicit_key (B25 Accountant
--      student / guardian reads) also honours only ACCOUNTANT catalog keys, i.e. never a students_* or
--      other operational key.
--   3. BEFORE INSERT / UPDATE trigger on role_assignments:
--        * WARDEN / ACCOUNTANT: a key outside the role's catalog is rejected (22023, hint
--          STAFF_PERMISSION_NOT_IN_ROLE_CATALOG). A non-empty bag is stored complete: every catalog key
--          of the role, missing ones filled with the role default; a bag equal to the defaults is stored
--          as '{}' ("Role defaults"). Stored bags are therefore either '{}' or complete, so older app
--          builds that still resolve "non-empty bag, absent key = on" read the same answer.
--        * WARDEN only: payments_create = true needs invoices_view = true (a Warden has to see the dues
--          to collect against them); otherwise 22023, hint STAFF_PERMISSION_REQUIRES_KEY. invoices_view
--          alone is allowed (read-only). Checked on the complete bag, so '{"payments_create": true}'
--          is rejected (absent invoices_view = default false).
--        * Any other role: a staff catalog key is rejected (it would mean nothing there).
--   4. Existing data, preserving every person's effective access for the keys their role keeps:
--        * keys outside the role's catalog are removed (e.g. an Accountant's students_* / attendance /
--          gate keys, a Warden's finance keys other than the cash-collection pair payments_create /
--          invoices_view, which are kept as stored) - that access is withdrawn on purpose;
--        * a customised Warden's absent keys are written out with the value they effectively had
--          (on, except students_delete / rooms_beds_create / rooms_beds_delete, which were off, and
--          invoices_view / payments_create: an absent finance key was off for a Warden before PRM1);
--        * a Warden with an explicit payments_create = true and invoices_view false / absent gets
--          invoices_view = true so collection keeps working (listed as added_keys in the audit row);
--        * an Accountant's absent keys already resolved to the catalog default;
--        * bags equal to the role defaults become '{}'. Each changed row gets an audit_logs entry.
--      Post-check (read-only) after applying:
--        SELECT user_id, permissions->'payments_create', permissions->'invoices_view'
--          FROM public.role_assignments WHERE role = 'WARDEN' AND permissions <> '{}';
--      Expected on production (2026-12-09 read): three true / true rows (the Wardens who held every
--      finance key keep collection and lose the other 11 finance keys incl. payments_view) and one
--      false / false row; the '{}' Wardens stay '{}' (collection off).
--   5. Raw-write paths that payments_create would otherwise open to a Warden with Cash collection on
--      are closed for every client role: the INSERT policies payments_staff_insert,
--      dep_ledger_staff_insert and porders_staff_insert (WITH CHECK can_create_payments) are dropped,
--      and public.activate_allocation(uuid) is no longer executable by authenticated. No client
--      writes those tables or calls activate_allocation directly: the writers are SECURITY DEFINER
--      functions owned by postgres (record_manual_payment, complete_move_out, ...) and the
--      service-role Edge Functions (razorpay-webhook, razorpay-create-order). Students / paying
--      parents keep porders_student_insert. Recording therefore only runs through
--      record_manual_payment / fn_record_cash_payment, with their balance, status and audit checks.
--   6. Stored receipt files (storage bucket `receipts`) need payment-history access: the SELECT policy
--      receipts_finance_select moves from can_view_invoices to can_view_payments, plus a recorder-only
--      branch (private.is_payment_recorder) so a Warden with Cash collection reads only the receipts
--      of the payments they recorded. "View dues" no longer opens the property's payment ledger
--      through the receipt files.
--   Scope note (open question for the owner, see docs/MEMORY.md): finance permissions are checked per
--   PROPERTY, never per block, so Cash collection on a block-scoped Warden covers every student of the
--   property. The Admin > Staff editor says so; no live Warden is block-scoped (2026-12-09 read).
--
-- Rollback: redeploy the 20261208092700 helper bodies (private.<name>) and the 20261208092200
-- fn_accountant_has_explicit_key body, and drop the trigger; the normalised bags are valid under the
-- old rules too. Keep the 2b helper body on a partial rollback: it is what stops a foreign key from
-- re-opening full student rows to an Accountant once the trigger is gone. Section 5 is NOT part of a
-- rollback while any Warden holds payments_create: recreating the three INSERT policies or
-- re-granting activate_allocation to authenticated would let that Warden write raw payments /
-- deposit-ledger rows / payment orders or activate a stay without a payment. Section 6 is not part of
-- a rollback either while any Warden holds invoices_view: the old can_view_invoices receipt read would
-- hand that Warden every stored receipt of the property.
--
-- supabase/tests/rls_tests.sql: blocks that grant one role another role's keys (sections 13 / 14 / 15,
-- B25 Accountant students_edit / gate_passes_view) now fail with 22023 by design; their PRM1
-- replacements are in the PRM1 test section. The Warden cash-collection blocks (the fn_add_student_charge
-- 4b block, the B12 tail and P7/B12) are restored there in updated form (the Warden gets the
-- invoices_view + payments_create pair), plus the PRM-CASH blocks for the dependency rule, scope,
-- the section 5 hardening and the section 6 receipt read.
-- =============================================================================

DO $pre$
BEGIN
  IF to_regprocedure('private.has_finance_permission(uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('private.has_role_permission(uuid,uuid,uuid,public.app_role,text)') IS NULL
     OR to_regprocedure('private.has_operational_permission_property(uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('private.has_operational_permission_scope(uuid,uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('private.is_super_admin(uuid)') IS NULL
     OR to_regprocedure('private.can_view_payments(uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('private.can_create_payments(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'staff_permission_catalog: private permission helpers are missing; apply 20261208092700_private_role_helpers.sql first';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. The catalog
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.staff_permission_catalog()
RETURNS TABLE (role public.app_role, key text, default_allowed boolean)
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  VALUES
    -- WARDEN: residents and rooms
    ('WARDEN'::public.app_role, 'students_view'::text,       true),
    ('WARDEN'::public.app_role, 'students_create'::text,     true),
    ('WARDEN'::public.app_role, 'students_edit'::text,       true),
    ('WARDEN'::public.app_role, 'students_delete'::text,     false),
    ('WARDEN'::public.app_role, 'allocations_view'::text,    true),
    ('WARDEN'::public.app_role, 'allocations_create'::text,  false),
    ('WARDEN'::public.app_role, 'allocations_edit'::text,    false),
    ('WARDEN'::public.app_role, 'rooms_beds_view'::text,     true),
    ('WARDEN'::public.app_role, 'rooms_beds_create'::text,   false),
    ('WARDEN'::public.app_role, 'rooms_beds_edit'::text,     false),
    ('WARDEN'::public.app_role, 'rooms_beds_delete'::text,   false),
    -- WARDEN: daily operations
    ('WARDEN'::public.app_role, 'attendance_view'::text,     true),
    ('WARDEN'::public.app_role, 'attendance_create'::text,   true),
    ('WARDEN'::public.app_role, 'attendance_edit'::text,     true),
    ('WARDEN'::public.app_role, 'attendance_delete'::text,   true),
    ('WARDEN'::public.app_role, 'complaints'::text,          true),
    ('WARDEN'::public.app_role, 'gate_passes_view'::text,    true),
    ('WARDEN'::public.app_role, 'gate_passes_create'::text,  true),
    ('WARDEN'::public.app_role, 'gate_passes_edit'::text,    true),
    ('WARDEN'::public.app_role, 'gate_passes_delete'::text,  true),
    ('WARDEN'::public.app_role, 'gate_events'::text,         true),
    ('WARDEN'::public.app_role, 'visitors_view'::text,       true),
    ('WARDEN'::public.app_role, 'visitors_create'::text,     true),
    ('WARDEN'::public.app_role, 'visitors_edit'::text,       true),
    ('WARDEN'::public.app_role, 'visitors_delete'::text,     true),
    ('WARDEN'::public.app_role, 'notices'::text,             false),
    ('WARDEN'::public.app_role, 'mess_menus'::text,          false),
    ('WARDEN'::public.app_role, 'feedback'::text,            false),
    -- WARDEN: move-out
    ('WARDEN'::public.app_role, 'refund_verification'::text, false),
    -- WARDEN: cash collection (optional, off by default). payments_create needs invoices_view (trigger,
    -- section 4). Only these two finance keys: no invoice writes, refunds, fee plans, payments_view
    -- (payment history / deposit ledger) or payment edits for a Warden.
    ('WARDEN'::public.app_role, 'invoices_view'::text,       false),
    ('WARDEN'::public.app_role, 'payments_create'::text,     false),
    -- WARDEN: reports (menu visibility only; report data is RLS-scoped)
    ('WARDEN'::public.app_role, 'reports_view'::text,        false),
    -- ACCOUNTANT: finance
    ('ACCOUNTANT'::public.app_role, 'fee_plans_view'::text,   true),
    ('ACCOUNTANT'::public.app_role, 'fee_plans_create'::text, true),
    ('ACCOUNTANT'::public.app_role, 'fee_plans_edit'::text,   true),
    ('ACCOUNTANT'::public.app_role, 'fee_plans_delete'::text, false),
    ('ACCOUNTANT'::public.app_role, 'invoices_view'::text,    true),
    ('ACCOUNTANT'::public.app_role, 'invoices_create'::text,  true),
    ('ACCOUNTANT'::public.app_role, 'invoices_edit'::text,    true),
    ('ACCOUNTANT'::public.app_role, 'invoices_delete'::text,  false),
    ('ACCOUNTANT'::public.app_role, 'payments_view'::text,    true),
    ('ACCOUNTANT'::public.app_role, 'payments_create'::text,  true),
    ('ACCOUNTANT'::public.app_role, 'payments_edit'::text,    false),
    ('ACCOUNTANT'::public.app_role, 'payments_delete'::text,  false),
    ('ACCOUNTANT'::public.app_role, 'refunds'::text,          true),
    -- ACCOUNTANT: reports (menu visibility only)
    ('ACCOUNTANT'::public.app_role, 'reports_view'::text,     false)
$$;

COMMENT ON FUNCTION private.staff_permission_catalog() IS
  'PRM1: every permission key a WARDEN (32) / ACCOUNTANT (14) can hold and the role default. A Warden''s only finance keys are the optional cash-collection pair invoices_view + payments_create (both default off; payments_create needs invoices_view). Mirrored exactly by web src/schemas/staff-permissions.ts and mobile src/features/permissions/staff-catalog.ts.';

-- The role default for a key; NULL when the key is not in that role's catalog.
CREATE OR REPLACE FUNCTION private.staff_permission_default(_role public.app_role, _key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT c.default_allowed
    FROM private.staff_permission_catalog() AS c
   WHERE c.role = _role AND c.key = _key
$$;

-- Effective value of a key for one WARDEN / ACCOUNTANT assignment: an explicit boolean wins, an absent
-- key is the role default, a key outside the role's catalog (or any other role) is false.
CREATE OR REPLACE FUNCTION private.staff_permission_allowed(_role public.app_role, _permissions jsonb, _key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT CASE
              WHEN jsonb_typeof(_permissions -> c.key) = 'boolean' THEN (_permissions ->> c.key)::boolean
              ELSE c.default_allowed
            END
       FROM private.staff_permission_catalog() AS c
      WHERE c.role = _role AND c.key = _key),
    false)
$$;

-- No user id, no table read: pure catalog data. The trigger below runs as the writing client
-- (SECURITY INVOKER), so the client roles that write role_assignments need EXECUTE; private is not an
-- exposed schema, so this adds nothing to the API.
REVOKE ALL ON FUNCTION private.staff_permission_catalog() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.staff_permission_default(public.app_role, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.staff_permission_allowed(public.app_role, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.staff_permission_catalog() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.staff_permission_default(public.app_role, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.staff_permission_allowed(public.app_role, jsonb, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. The four permission helpers: one rule, same signatures (OID, owner, grants and the policies that
--    reference them are kept by CREATE OR REPLACE). Implementations only; the public caller-only
--    wrappers from 20261208092700 call these and are not touched.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.has_finance_permission(_user_id uuid, _tenant_id uuid, _property_id uuid, _key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = _user_id
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND (
         ra.role = 'HOSTEL_ADMIN'::public.app_role
         OR private.staff_permission_allowed(ra.role, ra.permissions, _key)
       )
  );
$$;

CREATE OR REPLACE FUNCTION private.has_role_permission(_user_id uuid, _tenant_id uuid, _property_id uuid, _default_role public.app_role, _key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- _default_role is kept for the signature only: the catalog decides which role holds _key by default.
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = _user_id
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND (
         ra.role = 'HOSTEL_ADMIN'::public.app_role
         OR private.staff_permission_allowed(ra.role, ra.permissions, _key)
       )
  );
$$;

CREATE OR REPLACE FUNCTION private.has_operational_permission_property(_user_id uuid, _tenant_id uuid, _property_id uuid, _key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = _user_id
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND (
         ra.role = 'HOSTEL_ADMIN'::public.app_role
         OR private.staff_permission_allowed(ra.role, ra.permissions, _key)
       )
  );
$$;

CREATE OR REPLACE FUNCTION private.has_operational_permission_scope(_user_id uuid, _tenant_id uuid, _property_id uuid, _block_id uuid, _key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.role_assignments ra
     WHERE ra.user_id = _user_id
       AND ra.tenant_id = _tenant_id
       AND ra.is_active = true
       AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND (ra.block_id IS NULL OR ra.block_id = _block_id)
       AND (
         ra.role = 'HOSTEL_ADMIN'::public.app_role
         OR private.staff_permission_allowed(ra.role, ra.permissions, _key)
       )
  );
$$;

-- -----------------------------------------------------------------------------
-- 2b. The Accountant student-row helper of 20261208092200 (B25). fn_accountant_has_explicit_key
--     backs the "students accountant granted read" policy (fn_accountant_reads_student_rows) and the
--     guardian / link reads (fn_accountant_reads_student_link / _guardian); every caller passes
--     operational keys (students_*, attendance_*, complaints, gate_*, visitors_*, mess_menus). It
--     honoured an explicit `true` for any of them. Now only a key of the ACCOUNTANT catalog counts,
--     so those policies can no longer be satisfied: an Accountant reads student identity only through
--     the fn_student_finance_* RPCs, even if a foreign key ever reached a stored bag (the trigger below
--     dropped on rollback, a superuser write with triggers disabled, ...). Same signature, owner and
--     grants; search_path pinned to '' and auth.uid() wrapped for the per-row policy call.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_accountant_has_explicit_key(_tenant_id uuid, _property_id uuid, _keys text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.role_assignments ra
     WHERE ra.user_id = (SELECT auth.uid()) AND ra.tenant_id = _tenant_id
       AND ra.role = 'ACCOUNTANT'::public.app_role
       AND ra.is_active AND ra.revoked_at IS NULL
       AND (ra.property_id IS NULL OR ra.property_id = _property_id)
       AND EXISTS (SELECT 1 FROM unnest(_keys) AS k(key)
                    WHERE private.staff_permission_default('ACCOUNTANT'::public.app_role, k.key) IS NOT NULL
                      AND (ra.permissions ->> k.key) = 'true')
  )
$$;

COMMENT ON FUNCTION public.fn_accountant_has_explicit_key(uuid, uuid, text[]) IS
  'PRM1: the CALLER is an active Accountant on this property with an explicit true for one of _keys that is in the ACCOUNTANT catalog. Operational keys (students_*, attendance, gate, ...) are never in it, so the B25 accountant student / guardian read policies are always false.';

REVOKE ALL ON FUNCTION public.fn_accountant_has_explicit_key(uuid, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_accountant_has_explicit_key(uuid, uuid, text[]) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Existing data (before the trigger, so the rewrite is computed from the stored bags as they are)
-- -----------------------------------------------------------------------------
DO $data$
DECLARE
  r          record;
  v_full     jsonb;
  v_defaults jsonb;
  v_after    jsonb;
  v_removed  text[];
  v_added    text[];
BEGIN
  FOR r IN
    SELECT ra.id, ra.tenant_id, ra.property_id, ra.role, ra.permissions
      FROM public.role_assignments ra
     WHERE ra.role IN ('WARDEN'::public.app_role, 'ACCOUNTANT'::public.app_role)
       AND ra.permissions <> '{}'::jsonb
     ORDER BY ra.id
       FOR UPDATE
  LOOP
    SELECT jsonb_object_agg(
             c.key,
             CASE
               WHEN jsonb_typeof(r.permissions -> c.key) = 'boolean' THEN r.permissions -> c.key
               -- what a customised Warden's absent key resolved to before this migration (the old
               -- has_finance_permission / has_role_permission honoured a Warden's finance key only
               -- when it was an explicit true, so an absent invoices_view / payments_create was off)
               WHEN r.role = 'WARDEN'::public.app_role
                 THEN to_jsonb(c.key NOT IN ('students_delete', 'rooms_beds_create', 'rooms_beds_delete',
                                             'invoices_view', 'payments_create'))
               ELSE to_jsonb(c.default_allowed)
             END),
           jsonb_object_agg(c.key, c.default_allowed)
      INTO v_full, v_defaults
      FROM private.staff_permission_catalog() AS c
     WHERE c.role = r.role;

    -- Never write a bag the trigger would reject: a Warden who may collect keeps the dues they collect
    -- against (payments_create = true needs invoices_view = true).
    v_added := '{}';
    IF r.role = 'WARDEN'::public.app_role
       AND v_full -> 'payments_create' = 'true'::jsonb
       AND v_full -> 'invoices_view' IS DISTINCT FROM 'true'::jsonb THEN
      v_full := v_full || '{"invoices_view": true}'::jsonb;
      v_added := ARRAY['invoices_view'];
    END IF;

    v_after := CASE WHEN v_full = v_defaults THEN '{}'::jsonb ELSE v_full END;

    IF v_after IS DISTINCT FROM r.permissions THEN
      SELECT COALESCE(array_agg(k ORDER BY k), '{}')
        INTO v_removed
        FROM jsonb_object_keys(r.permissions) AS k
       WHERE private.staff_permission_default(r.role, k) IS NULL;

      UPDATE public.role_assignments SET permissions = v_after WHERE id = r.id;

      INSERT INTO public.audit_logs
        (tenant_id, property_id, actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
      VALUES
        (r.tenant_id, r.property_id, NULL, 'ROLE_PERMISSIONS_NORMALIZED', 'role_assignments', r.id,
         jsonb_build_object('role', r.role, 'permissions', r.permissions),
         jsonb_build_object('role', r.role, 'permissions', v_after),
         jsonb_build_object('migration', '20261209090100_staff_permission_catalog',
                            'removed_keys', to_jsonb(v_removed),
                            'added_keys', to_jsonb(v_added)));
    END IF;
  END LOOP;
END
$data$;

-- -----------------------------------------------------------------------------
-- 4. Every later write: reject keys outside the role's catalog, store complete or '{}'
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_role_assignments_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_bad      text;
  v_full     jsonb;
  v_defaults jsonb;
BEGIN
  -- Not an object: role_assignments_permissions_shape reports it.
  IF NEW.permissions IS NULL OR jsonb_typeof(NEW.permissions) <> 'object' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IN ('WARDEN'::public.app_role, 'ACCOUNTANT'::public.app_role) THEN
    SELECT k INTO v_bad
      FROM jsonb_object_keys(NEW.permissions) AS k
     WHERE private.staff_permission_default(NEW.role, k) IS NULL
     ORDER BY k
     LIMIT 1;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'Permission "%" does not apply to the % role.', v_bad, initcap(replace(NEW.role::text, '_', ' '))
        USING ERRCODE = '22023', HINT = 'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG';
    END IF;

    IF NEW.permissions <> '{}'::jsonb THEN
      -- Non-boolean values are kept as sent so role_assignments_permissions_shape rejects them.
      SELECT jsonb_object_agg(c.key, COALESCE(NEW.permissions -> c.key, to_jsonb(c.default_allowed))),
             jsonb_object_agg(c.key, c.default_allowed)
        INTO v_full, v_defaults
        FROM private.staff_permission_catalog() AS c
       WHERE c.role = NEW.role;

      -- Warden cash collection: "Collect" needs "View dues". Checked on the complete bag, so an absent
      -- invoices_view (default false) fails too. A '{}' bag is all defaults (both off) and never fails.
      IF NEW.role = 'WARDEN'::public.app_role
         AND private.staff_permission_allowed(NEW.role, v_full, 'payments_create')
         AND NOT private.staff_permission_allowed(NEW.role, v_full, 'invoices_view') THEN
        RAISE EXCEPTION 'Collecting payments needs "View dues" for a Warden.'
          USING ERRCODE = '22023', HINT = 'STAFF_PERMISSION_REQUIRES_KEY',
                DETAIL = 'payments_create = true requires invoices_view = true.';
      END IF;

      NEW.permissions := CASE WHEN v_full = v_defaults THEN '{}'::jsonb ELSE v_full END;
    END IF;
  ELSE
    SELECT k INTO v_bad
      FROM jsonb_object_keys(NEW.permissions) AS k
     WHERE EXISTS (SELECT 1 FROM private.staff_permission_catalog() AS c WHERE c.key = k)
     ORDER BY k
     LIMIT 1;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'Permission "%" does not apply to the % role.', v_bad, initcap(replace(NEW.role::text, '_', ' '))
        USING ERRCODE = '22023', HINT = 'STAFF_PERMISSION_NOT_IN_ROLE_CATALOG';
    END IF;
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.fn_role_assignments_staff_permissions() IS
  'PRM1: WARDEN / ACCOUNTANT permissions must be keys of the role catalog (private.staff_permission_catalog; 22023, hint STAFF_PERMISSION_NOT_IN_ROLE_CATALOG); a non-empty bag is stored complete, a bag equal to the role defaults as {}. For a WARDEN, payments_create = true (Cash collection) requires invoices_view = true (22023, hint STAFF_PERMISSION_REQUIRES_KEY). Staff keys are rejected on every other role.';

REVOKE ALL ON FUNCTION public.fn_role_assignments_staff_permissions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_role_assignments_staff_permissions ON public.role_assignments;
CREATE TRIGGER trg_role_assignments_staff_permissions
  BEFORE INSERT OR UPDATE OF permissions, role ON public.role_assignments
  FOR EACH ROW EXECUTE FUNCTION public.fn_role_assignments_staff_permissions();

COMMENT ON COLUMN public.role_assignments.permissions IS
  'Per-person permission overrides. WARDEN / ACCOUNTANT (PRM1): only keys of the role catalog (private.staff_permission_catalog); {} = role defaults ("Customize permissions" off), otherwise every catalog key of the role is stored explicitly. Absent key = role default; a key outside the role catalog is never honoured. A WARDEN''s only finance keys are the optional cash-collection pair invoices_view ("View dues") + payments_create ("Collect"), both default off, and payments_create = true requires invoices_view = true. HOSTEL_ADMIN is always unconditional (complaint_reopen_override is its only key). STUDENT rows hold student_* module keys (see has_student_permission_for_user).';

-- -----------------------------------------------------------------------------
-- 5. Close the raw-write paths behind can_create_payments (Warden cash collection must go through
--    record_manual_payment / fn_record_cash_payment, never a direct row write)
-- -----------------------------------------------------------------------------
-- Live (2026-12-09) these three INSERT policies admit any caller with can_create_payments, i.e. a
-- Warden with Cash collection on: a PostgREST insert could add a CAPTURED payment (which
-- trg_payments_recalc_invoice turns into a PAID invoice), a deposit-ledger credit / deduction or a
-- payment order, skipping the balance / status / audit checks. No client path inserts into these
-- tables (definer functions owned by postgres bypass RLS; Edge Functions use the service role), so
-- they are dropped for every staff role, the Accountant included. porders_student_insert (student /
-- paying parent order creation) is unchanged.
DROP POLICY IF EXISTS payments_staff_insert ON public.payments;
DROP POLICY IF EXISTS dep_ledger_staff_insert ON public.deposit_ledger_entries;
DROP POLICY IF EXISTS porders_staff_insert ON public.payment_orders;

-- activate_allocation admits HOSTEL_ADMIN OR can_create_payments, so a Warden with Cash collection
-- could activate any PENDING_PAYMENT stay (student ACTIVE, bed OCCUPIED, DEPOSIT_RECEIVED credit)
-- without collecting anything. Every caller is SECURITY DEFINER (record_manual_payment) or the service
-- role (razorpay-webhook, fn_record_gateway_payment); no src/ or mobile caller.
REVOKE ALL ON FUNCTION public.activate_allocation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_allocation(uuid) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. Stored receipt files: payment records, so payment-history access (not "View dues")
-- -----------------------------------------------------------------------------
-- receipts_finance_select admitted anyone with can_view_invoices on the path's tenant / property,
-- i.e. a Warden with "View dues". Every receipt file shows the amount, mode, UTR / cheque reference,
-- gateway transaction id, student and recorder of one payment, so that read was the property's whole
-- payment ledger (online payments and other staff's collections included), the access PRM1 withholds
-- from a Warden by leaving out payments_view. Now:
--   * super admin, or can_view_payments on the path's tenant / property (Hostel Admin, an Accountant
--     with payments_view): every receipt of the property, as before for them;
--   * anyone else who may still record payments there (can_create_payments, i.e. a Warden with Cash
--     collection on): only the receipt of a payment they recorded themself (payments.recorded_by =
--     caller; the payment id is the file name, `{tenant}/{property}/{payment_id}.html`, as written by
--     _shared/receipt.ts). Turning the toggle off removes even that.
-- An Accountant with payments_view switched off loses receipt reads too (consistent: they cannot read
-- the payments either). No web or mobile screen reads this bucket (receipts are rendered on the
-- client); students / paying parents keep receipts_student_parent_select. Writes stay service-role
-- only (20261208092800).
CREATE OR REPLACE FUNCTION private.is_payment_recorder(_user_id uuid, _tenant_id uuid, _property_id uuid, _payment_ref text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- _payment_ref is untrusted text (a storage file name without extension): only a well-formed uuid
  -- is cast (CASE guarantees the order), anything else matches no payment.
  SELECT EXISTS (
    SELECT 1
      FROM public.payments p
     WHERE p.id = CASE
                    WHEN _payment_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      THEN _payment_ref::uuid
                  END
       AND p.tenant_id = _tenant_id
       AND p.property_id = _property_id
       AND p.recorded_by = _user_id
  )
$$;

COMMENT ON FUNCTION private.is_payment_recorder(uuid, uuid, uuid, text) IS
  'PRM1: _user_id recorded the payment whose id is _payment_ref (text, e.g. a receipt file name) on this tenant / property. Backs the recorder-only branch of storage receipts_finance_select (a Warden with Cash collection reads only the receipts of their own collections).';

REVOKE ALL ON FUNCTION private.is_payment_recorder(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_payment_recorder(uuid, uuid, uuid, text) TO authenticated, service_role;

DROP POLICY IF EXISTS receipts_finance_select ON storage.objects;
CREATE POLICY receipts_finance_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (
      private.is_super_admin((SELECT auth.uid()))
      OR private.can_view_payments((SELECT auth.uid()),
                                   (NULLIF((storage.foldername(name))[1], ''))::uuid,
                                   (NULLIF((storage.foldername(name))[2], ''))::uuid)
      OR (
        private.can_create_payments((SELECT auth.uid()),
                                    (NULLIF((storage.foldername(name))[1], ''))::uuid,
                                    (NULLIF((storage.foldername(name))[2], ''))::uuid)
        AND private.is_payment_recorder((SELECT auth.uid()),
                                        (NULLIF((storage.foldername(name))[1], ''))::uuid,
                                        (NULLIF((storage.foldername(name))[2], ''))::uuid,
                                        split_part(storage.filename(name), '.', 1))
      )
    )
  );

INSERT INTO public.backend_capabilities (key) VALUES ('PRM1') ON CONFLICT DO NOTHING;
