-- =============================================================================
-- WFP1 (2026-12-12): a granular optional "Finance" permission section for the WARDEN role, replacing
-- the two-key Cash collection toggle of PRM1 (20261209090100_staff_permission_catalog.sql).
--
-- Owner request: the Admin > Staff "Edit Warden permissions" dialog gets a Finance section with one
-- toggle per finance area / action, and the Warden Finance module, menu, routes and action buttons
-- follow each toggle.
--
-- What changes (catalog + trigger + stored bags only; no RLS policy, table, function signature or
-- grant changes - every finance helper already reads private.staff_permission_catalog() through
-- private.staff_permission_allowed(), so extending the catalog is what extends them):
--   1. private.staff_permission_catalog(): eleven new WARDEN keys, all default OFF
--        fee_plans_view, fee_plans_create, fee_plans_edit, fee_plans_delete,
--        invoices_create, invoices_edit, invoices_delete,
--        payments_view, payments_edit, payments_delete,
--        refunds                      (raise a refund REQUEST; see "Not granted" below)
--      joining the existing invoices_view and payments_create. WARDEN goes from 32 to 43 keys.
--   2. fn_role_assignments_staff_permissions(): the single "payments_create needs invoices_view" rule
--      becomes a list of WARDEN dependencies (hint STAFF_PERMISSION_REQUIRES_KEY, unchanged):
--        payments_create  -> invoices_view      invoices_create -> invoices_view
--        invoices_edit / invoices_delete -> invoices_view   fee_plans_create / _edit / _delete -> fee_plans_view
--        payments_edit / payments_delete -> payments_view
--        refunds          -> payments_view      (initiateRefund reads the payment it refunds)
--   3. Customised Warden bags are stored complete (PRM1), so every existing non-empty WARDEN bag gets
--      the eleven new keys written out as false (old app builds read an absent key in a non-empty bag as
--      ON). A bag that then equals the role defaults is stored as '{}'. Each changed row is audited.
--
-- Not a Warden permission: REFUND APPROVAL. It is not a permission key at all: it is Hostel-Admin-only
-- (maker-checker, initiator <> approver) and is untouched. `refunds` for a Warden means "raise a
-- request"; the existing refund workflow keeps a different user approving it. (invoices_delete,
-- fee_plans_delete, payments_edit and payments_delete joined the catalog on owner request, 2026-12-12.)
--
-- Scope note: finance keys are checked per PROPERTY, never per block (has_finance_permission), so a
-- block-scoped Warden with a finance key covers every student of the property. The staff dialog says so.
--
-- Review before applying (this widens a security boundary; it was not applied or tested by the author):
--   * payments_view on a Warden also opens payment history, the deposit ledger and, through
--     receipts_finance_select (PRM1 section 6), every stored receipt file of the property.
--   * The raw-write hardening of PRM1 section 5 (no client INSERT on payments / deposit ledger /
--     payment orders; activate_allocation service-role only) is unchanged and still applies.
--   * Run supabase/tests/rls_tests.sql (the PRM1 / PRM-CASH blocks were updated with this change).
--   * Mobile mirrors the catalog in src/features/permissions/staff-catalog.ts (another repo): update it
--     to the same 43 WARDEN keys before shipping, or the app will not show / honour the new toggles.
--
-- Rollback: re-apply the catalog and trigger bodies of 20261209090100 and strip the eleven keys from
-- WARDEN bags (UPDATE ... SET permissions = permissions - ARRAY[...]); do both in one transaction.
-- =============================================================================

DO $pre$
BEGIN
  IF to_regprocedure('private.staff_permission_catalog()') IS NULL
     OR to_regprocedure('private.staff_permission_allowed(public.app_role,jsonb,text)') IS NULL
     OR to_regprocedure('public.fn_role_assignments_staff_permissions()') IS NULL THEN
    RAISE EXCEPTION 'warden_finance_permissions: apply 20261209090100_staff_permission_catalog.sql first';
  END IF;
END
$pre$;

-- -----------------------------------------------------------------------------
-- 1. The catalog (the 20261209090100 rows plus the eleven new WARDEN finance keys)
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
    -- WARDEN: finance (optional, every key off by default; dependencies are enforced by the trigger,
    -- section 2). No refund approval (it is not a permission key).
    ('WARDEN'::public.app_role, 'fee_plans_view'::text,      false),
    ('WARDEN'::public.app_role, 'fee_plans_create'::text,    false),
    ('WARDEN'::public.app_role, 'fee_plans_edit'::text,      false),
    ('WARDEN'::public.app_role, 'fee_plans_delete'::text,    false),
    ('WARDEN'::public.app_role, 'invoices_view'::text,       false),
    ('WARDEN'::public.app_role, 'invoices_create'::text,     false),
    ('WARDEN'::public.app_role, 'invoices_edit'::text,       false),
    ('WARDEN'::public.app_role, 'invoices_delete'::text,     false),
    ('WARDEN'::public.app_role, 'payments_view'::text,       false),
    ('WARDEN'::public.app_role, 'payments_edit'::text,       false),
    ('WARDEN'::public.app_role, 'payments_delete'::text,     false),
    ('WARDEN'::public.app_role, 'payments_create'::text,     false),
    ('WARDEN'::public.app_role, 'refunds'::text,             false),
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
  'PRM1 + WFP1: every permission key a WARDEN (43) / ACCOUNTANT (14) can hold and the role default. A Warden''s finance keys are the optional Finance section: fee_plans_view/create/edit/delete, invoices_view/create/edit/delete, payments_view/edit/delete, payments_create, refunds (raise a request); all default off; a write key needs its View key and refunds needs payments_view. Mirrored exactly by web src/schemas/staff-permissions.ts and mobile src/features/permissions/staff-catalog.ts.';

-- -----------------------------------------------------------------------------
-- 2. Trigger: reject keys outside the catalog, store complete or '{}', enforce Warden dependencies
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
  v_dep      record;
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

      -- Warden finance: a write key needs its View key (and a refund request needs payments_view).
      -- Checked on the complete bag, so an absent required key (default false) fails too. A '{}' bag
      -- is all defaults (everything off) and never fails.
      IF NEW.role = 'WARDEN'::public.app_role THEN
        FOR v_dep IN
          SELECT d.key, d.requires
            FROM (VALUES
                    ('payments_create'::text,  'invoices_view'::text),
                    ('invoices_create'::text,  'invoices_view'::text),
                    ('invoices_edit'::text,    'invoices_view'::text),
                    ('invoices_delete'::text,  'invoices_view'::text),
                    ('payments_edit'::text,    'payments_view'::text),
                    ('payments_delete'::text,  'payments_view'::text),
                    ('fee_plans_delete'::text, 'fee_plans_view'::text),
                    ('fee_plans_create'::text, 'fee_plans_view'::text),
                    ('fee_plans_edit'::text,   'fee_plans_view'::text),
                    ('refunds'::text,          'payments_view'::text)
                 ) AS d(key, requires)
        LOOP
          IF private.staff_permission_allowed(NEW.role, v_full, v_dep.key)
             AND NOT private.staff_permission_allowed(NEW.role, v_full, v_dep.requires) THEN
            RAISE EXCEPTION 'The Warden permission "%" needs "%" turned on too.', v_dep.key, v_dep.requires
              USING ERRCODE = '22023', HINT = 'STAFF_PERMISSION_REQUIRES_KEY',
                    DETAIL = v_dep.key || ' = true requires ' || v_dep.requires || ' = true.';
          END IF;
        END LOOP;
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
  'PRM1 + WFP1: WARDEN / ACCOUNTANT permissions must be keys of the role catalog (private.staff_permission_catalog; 22023, hint STAFF_PERMISSION_NOT_IN_ROLE_CATALOG); a non-empty bag is stored complete, a bag equal to the role defaults as {}. For a WARDEN a finance write key needs its View key (payments_create / invoices_create / invoices_edit -> invoices_view, fee_plans_create / fee_plans_edit -> fee_plans_view, refunds -> payments_view; 22023, hint STAFF_PERMISSION_REQUIRES_KEY). Staff keys are rejected on every other role.';

REVOKE ALL ON FUNCTION public.fn_role_assignments_staff_permissions() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. Existing customised Warden bags: write the eleven new keys out as false (the trigger re-stores the
--    complete bag, or '{}' when it now equals the role defaults). The bag's own keys always win.
-- -----------------------------------------------------------------------------
DO $data$
DECLARE
  r       record;
  v_after jsonb;
BEGIN
  FOR r IN
    SELECT ra.id, ra.tenant_id, ra.property_id, ra.permissions
      FROM public.role_assignments ra
     WHERE ra.role = 'WARDEN'::public.app_role
       AND ra.permissions <> '{}'::jsonb
       AND NOT (ra.permissions ?& ARRAY['fee_plans_view', 'fee_plans_create', 'fee_plans_edit', 'fee_plans_delete',
                                        'invoices_create', 'invoices_edit', 'invoices_delete', 'payments_view', 'payments_edit',
                                        'payments_delete', 'refunds'])
     ORDER BY ra.id
       FOR UPDATE
  LOOP
    UPDATE public.role_assignments
       SET permissions = '{"fee_plans_view": false, "fee_plans_create": false, "fee_plans_edit": false, "fee_plans_delete": false,
                           "invoices_create": false, "invoices_edit": false, "invoices_delete": false,
                           "payments_view": false, "payments_edit": false, "payments_delete": false,
                           "refunds": false}'::jsonb || r.permissions
     WHERE id = r.id
    RETURNING permissions INTO v_after;

    INSERT INTO public.audit_logs
      (tenant_id, property_id, actor_user_id, action, entity_type, entity_id, before_data, after_data, metadata)
    VALUES
      (r.tenant_id, r.property_id, NULL, 'ROLE_PERMISSIONS_NORMALIZED', 'role_assignments', r.id,
       jsonb_build_object('role', 'WARDEN', 'permissions', r.permissions),
       jsonb_build_object('role', 'WARDEN', 'permissions', v_after),
       jsonb_build_object('migration', '20261212090000_warden_finance_permissions',
                          'added_keys', to_jsonb(ARRAY['fee_plans_view', 'fee_plans_create', 'fee_plans_edit', 'fee_plans_delete',
                                                       'invoices_create', 'invoices_edit', 'invoices_delete', 'payments_view', 'payments_edit',
                                        'payments_delete', 'refunds'])));
  END LOOP;
END
$data$;

COMMENT ON COLUMN public.role_assignments.permissions IS
  'Per-person permission overrides. WARDEN / ACCOUNTANT (PRM1 + WFP1): only keys of the role catalog (private.staff_permission_catalog); {} = role defaults ("Customize permissions" off), otherwise every catalog key of the role is stored explicitly. Absent key = role default; a key outside the role catalog is never honoured. A WARDEN''s finance keys are the optional Finance section (fee_plans_view/create/edit, invoices_view/create/edit, payments_view, payments_create, refunds = raise a request), all default off, with write keys requiring their View key. HOSTEL_ADMIN is always unconditional (complaint_reopen_override is its only key). STUDENT rows hold student_* module keys (see has_student_permission_for_user).';
