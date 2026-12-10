-- =============================================================================
-- Legacy permission-helper oracle (follow-up to BWR-4, 2026-12-08). Deploy after 20261208092600.
--
-- Problem: 92 SECURITY DEFINER helpers in `public` take the user to check as their first argument
--   (has_tenant_role(_user_id, ...), is_super_admin(_user_id), can_view_students(_user_id, ...),
--   is_guardian_of_student(_user_id, ...), ...). Everything in `public` is callable over the API
--   (POST /rest/v1/rpc/<name>), so any signed-in user could ask about ANY user: "is X a super admin",
--   "is X a warden of property P", "is X the guardian of student S". That leaks who holds which role
--   and which family is linked to which student. BWR-4 fixed the two notice helpers by hand; these
--   are the rest.
--
-- Fix (the pattern Supabase documents for RLS helpers): keep the implementation out of the API.
--   1. Each helper moves, unchanged, to a new schema `private` (ALTER FUNCTION ... SET SCHEMA).
--      `private` is NOT in the API's exposed schemas, so it cannot be called over REST or GraphQL.
--      RLS policies store the function's OID, not its name, so every existing policy follows the
--      function to `private` and keeps working with no extra call and no rewrite.
--   2. A public function with the SAME name, arguments and result replaces it. It is SECURITY
--      INVOKER and answers only:
--        * a direct client call (current_user anon / authenticated) about the caller themself
--          (first argument = auth.uid()); anything else gets false (NULL for the two text/enum
--          helpers), the same answer as for a user without the role;
--        * any call whose current_user is a trusted role: SECURITY DEFINER functions (including
--          definer triggers; current_user = their owner), service_role, cron. That keeps every
--          internal cross-user check working, e.g. the definer notification fan-out triggers that ask
--          can_view_complaints(r.user_id, ...) for each recipient, with no change to them.
--        * NOT a SECURITY INVOKER trigger or function: it runs as the client role (anon /
--          authenticated), so it may ask only about auth.uid(). An invoker context that needs a
--          cross-user answer must call private.<name> directly (see fn_complaint_comment_set_author_role
--          at the end of this file).
--      Function bodies, the web/mobile apps and Edge Functions call helpers by name, so they reach
--      this public version. Every app call site passes the signed-in user's own id except the
--      "resolved by Super Admin" complaint label, which now uses fn_complaint_resolved_by_support.
--   3. Nested helper calls inside the moved helpers are written schema-qualified
--      (public.<helper>(...)), which search_path does not change. After the move each moved body is
--      regenerated with every public.<moved helper>( call rewritten to private.<moved helper>(, so
--      nested checks skip the wrapper hop (no extra non-inlinable call per policy row). The migration
--      asserts that no moved body still calls a public wrapper.
--   4. Every function in `private` loses the PUBLIC EXECUTE it carried over from `public`; the
--      explicit anon / authenticated / service_role grants stay (policies need them).
--
-- Rules from here on (also in CLAUDE.md; docs/MEMORY.md still has to be brought in line):
--   * New RLS helpers that take a user id go in `private` (policy calls: private.fn(auth.uid(), ...)),
--     or in `public` only if they read auth.uid() themselves and take no user id.
--   * Inside a private helper, call other helpers as private.<fn>(...), never public.<fn>(...).
--   * Every function added to `private` needs its own `REVOKE ALL ON FUNCTION private.<fn>(...) FROM
--     PUBLIC` plus explicit GRANTs: Postgres gives new functions EXECUTE to PUBLIC by default, and a
--     per-schema ALTER DEFAULT PRIVILEGES ... REVOKE cannot take that away (see below).
--   * Do NOT `CREATE OR REPLACE` one of the public wrappers below with a helper body: that would put
--     the any-user answer back on the API. Change private.<name> instead.
--   * Grants on private.<name> must stay: policies run as the querying role and need EXECUTE.
--
-- Nothing else changes: same signatures in `public` (generated types unchanged), same grants, same
-- results for every caller that asks about itself.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;
COMMENT ON SCHEMA private IS
  'Implementations of RLS permission helpers. Not exposed over the Data API; public has caller-only wrappers with the same names.';
REVOKE ALL ON SCHEMA private FROM PUBLIC;
-- USAGE lets RLS policies and the public wrappers (SECURITY INVOKER) reach the functions when the
-- query runs as anon / authenticated. It does not expose anything: only exposed schemas are
-- reachable over the API.
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;
-- No ALTER DEFAULT PRIVILEGES here: per-schema default privileges are only added on top of the global
-- ones, and a per-schema REVOKE only undoes an earlier per-schema GRANT, so
-- `ALTER DEFAULT PRIVILEGES IN SCHEMA private REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC` does nothing.
-- The global form (FOR ROLE postgres, every schema) was not used because it would change the default
-- for every future function in every schema. Instead the existing functions are revoked from PUBLIC
-- after the move (below, with an assertion) and every later migration that adds a function to private
-- must REVOKE ALL ... FROM PUBLIC itself. The assertion below only covers this migration; the
-- "SEC-A: no function in private is executable by PUBLIC" test block (to be appended to
-- supabase/tests/rls_tests.sql together with this migration) checks it for later ones.

DO $mig$
DECLARE
  -- Every SECURITY DEFINER helper in public whose first argument is the user to check and which a
  -- client role can execute: 87 live on 2026-12-08 plus 5 added by 20261208090800 / 091300.
  v_helpers text[] := ARRAY[
    'can_access_conversation(uuid,uuid)',
    'can_create_allocations(uuid,uuid,uuid,uuid)',
    'can_create_attendance(uuid,uuid,uuid,uuid)',
    'can_create_fee_plans(uuid,uuid,uuid)',
    'can_create_gate_passes(uuid,uuid,uuid,uuid)',
    'can_create_invoices(uuid,uuid,uuid)',
    'can_create_payments(uuid,uuid,uuid)',
    'can_create_rooms_beds(uuid,uuid,uuid)',
    'can_create_students(uuid,uuid,uuid)',
    'can_create_visitors(uuid,uuid,uuid)',
    'can_delete_attendance(uuid,uuid,uuid,uuid)',
    'can_delete_fee_plans(uuid,uuid,uuid)',
    'can_delete_gate_passes(uuid,uuid,uuid,uuid)',
    'can_delete_invoices(uuid,uuid,uuid)',
    'can_delete_own_recent_complaint_media(uuid,text)',
    'can_delete_payments(uuid,uuid,uuid)',
    'can_delete_rooms_beds(uuid,uuid,uuid)',
    'can_delete_students(uuid,uuid,uuid)',
    'can_delete_visitors(uuid,uuid,uuid)',
    'can_edit_allocations(uuid,uuid,uuid,uuid)',
    'can_edit_attendance(uuid,uuid,uuid,uuid)',
    'can_edit_fee_plans(uuid,uuid,uuid)',
    'can_edit_gate_passes(uuid,uuid,uuid,uuid)',
    'can_edit_invoices(uuid,uuid,uuid)',
    'can_edit_payments(uuid,uuid,uuid)',
    'can_edit_rooms_beds(uuid,uuid,uuid,uuid)',
    'can_edit_students(uuid,uuid,uuid)',
    'can_edit_visitors(uuid,uuid,uuid)',
    'can_guardian_attach_complaint_document(uuid,uuid,uuid,uuid)',
    'can_guardian_attach_complaint_media(uuid,text)',
    'can_guardian_create_complaints(uuid,uuid)',
    'can_guardian_edit_own_complaints(uuid,uuid)',
    'can_guardian_view_child_profile(uuid,uuid)',
    'can_guardian_view_complaint_document(uuid,uuid,uuid)',
    'can_guardian_view_complaint_media(uuid,text)',
    'can_guardian_view_documents(uuid,uuid)',
    'can_guardian_view_notices(uuid,uuid)',
    'can_guardian_view_room_allocation(uuid,uuid)',
    'can_manage_complaints(uuid,uuid,uuid,uuid)',
    'can_manage_feedback(uuid,uuid,uuid)',
    'can_manage_gate_events(uuid,uuid,uuid)',
    'can_manage_mess_menus(uuid,uuid,uuid)',
    'can_manage_notices(uuid,uuid,uuid)',
    'can_manage_refunds(uuid,uuid,uuid)',
    'can_student_attach_complaint_document(uuid,uuid,uuid,uuid)',
    'can_student_edit_complaints(uuid,uuid)',
    'can_student_edit_finance(uuid,uuid)',
    'can_student_edit_gate_passes(uuid,uuid)',
    'can_student_edit_mess(uuid,uuid)',
    'can_student_edit_profile(uuid,uuid)',
    'can_student_view_attendance(uuid,uuid)',
    'can_student_view_complaint_document(uuid,uuid,uuid)',
    'can_student_view_complaints(uuid,uuid)',
    'can_student_view_finance(uuid,uuid)',
    'can_student_view_gate_passes(uuid,uuid)',
    'can_student_view_mess(uuid)',
    'can_student_view_mess_feedback(uuid,uuid)',
    'can_student_view_notices(uuid)',
    'can_student_view_profile(uuid,uuid)',
    'can_verify_refunds(uuid,uuid,uuid)',
    'can_view_allocations(uuid,uuid,uuid)',
    'can_view_attendance(uuid,uuid,uuid,uuid)',
    'can_view_complaints(uuid,uuid,uuid)',
    'can_view_fee_plans(uuid,uuid,uuid)',
    'can_view_gate_passes(uuid,uuid,uuid)',
    'can_view_invoices(uuid,uuid,uuid)',
    'can_view_payments(uuid,uuid,uuid)',
    'can_view_rooms_beds(uuid,uuid,uuid)',
    'can_view_students(uuid,uuid,uuid)',
    'can_view_visitors(uuid,uuid,uuid)',
    'fn_complaint_comment_author_role(uuid,uuid)',
    'get_user_role(uuid,uuid)',
    'has_any_tenant_role(uuid,uuid)',
    'has_finance_permission(uuid,uuid,uuid,text)',
    'has_operational_permission_property(uuid,uuid,uuid,text)',
    'has_operational_permission_scope(uuid,uuid,uuid,uuid,text)',
    'has_role_permission(uuid,uuid,uuid,app_role,text)',
    'has_student_permission_for_user(uuid,text,boolean)',
    'has_tenant_role(uuid,uuid,app_role)',
    'is_guardian_of_property(uuid,uuid)',
    'is_guardian_of_student(uuid,uuid)',
    'is_hostel_admin(uuid,uuid,uuid)',
    'is_own_student(uuid,uuid)',
    'is_own_student_property(uuid,uuid)',
    'is_owning_student(uuid,uuid)',
    'is_paying_parent(uuid,uuid)',
    'is_student_kyc_verified(uuid)',
    'is_super_admin(uuid)',
    'is_tenant_member(uuid,uuid)',
    'is_viewing_parent(uuid,uuid)',
    'warden_can_read_property(uuid,uuid,uuid)',
    'warden_can_write_scope(uuid,uuid,uuid,uuid)'
  ];
  v_sig          text;
  v_oids         oid[] := '{}';
  v_oid          oid;
  v_name         text;
  v_args         text;
  v_ident        text;
  v_result       text;
  v_call         text;
  v_deny         text;
  v_volatility   text;
  v_strict       text;
  v_role         text;
  v_old_path     text := current_setting('search_path');
  v_left         int;
  v_all_oids     oid[] := '{}';  -- every helper implementation (moved now or by an earlier run)
  v_names_alt    text;
  v_pattern      text;
  v_def          text;
BEGIN
  -- Resolve every signature first, under the migration's normal search_path (app_role etc.).
  FOREACH v_sig IN ARRAY v_helpers LOOP
    IF to_regprocedure('private.' || v_sig) IS NOT NULL THEN
      -- already moved by an earlier run of this migration; its body is still re-checked below
      v_all_oids := v_all_oids || to_regprocedure('private.' || v_sig)::oid;
      CONTINUE;
    END IF;
    v_oid := to_regprocedure('public.' || v_sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'private_role_helpers: public.% does not exist', v_sig;
    END IF;
    PERFORM 1 FROM pg_proc p
     WHERE p.oid = v_oid
       AND p.prosecdef
       AND NOT p.proretset
       AND p.proargtypes[0] = 'uuid'::regtype
       AND p.proargnames[1] IN ('_user_id', 'p_user_id');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'private_role_helpers: public.% is not a SECURITY DEFINER (user uuid, ...) helper', v_sig;
    END IF;
    v_oids := v_oids || v_oid;
    v_all_oids := v_all_oids || v_oid;  -- the OID survives ALTER FUNCTION ... SET SCHEMA
  END LOOP;

  -- From here every type and default prints schema-qualified, so the generated DDL is exact.
  PERFORM set_config('search_path', '', true);

  FOREACH v_oid IN ARRAY v_oids LOOP
    SELECT p.proname,
           pg_get_function_arguments(p.oid),
           pg_get_function_identity_arguments(p.oid),
           pg_get_function_result(p.oid),
           (SELECT string_agg('$' || i, ', ' ORDER BY i) FROM generate_series(1, p.pronargs) AS i),
           CASE WHEN p.prorettype = 'boolean'::regtype THEN 'false'
                ELSE 'NULL::' || pg_get_function_result(p.oid) END,
           CASE WHEN p.provolatile = 'v' THEN 'VOLATILE' ELSE 'STABLE' END,
           CASE WHEN p.proisstrict THEN 'STRICT' ELSE '' END
      INTO v_name, v_args, v_ident, v_result, v_call, v_deny, v_volatility, v_strict
      FROM pg_proc p
     WHERE p.oid = v_oid;

    -- 1. Move the implementation (policies follow it: they reference the OID).
    EXECUTE format('ALTER FUNCTION public.%I(%s) SET SCHEMA private', v_name, v_ident);
    EXECUTE format('ALTER FUNCTION private.%I(%s) SET search_path = private, public, pg_temp', v_name, v_ident);

    -- 2. Caller-only public wrapper with the same name, arguments (incl. defaults) and result.
    EXECUTE format(
      $ddl$CREATE FUNCTION public.%I(%s)
RETURNS %s
LANGUAGE sql
%s %s
SECURITY INVOKER
SET search_path = ''
AS $body$
  SELECT CASE
           WHEN CURRENT_USER NOT IN ('anon', 'authenticated') OR $1 = auth.uid()
             THEN private.%I(%s)
           ELSE %s
         END
$body$$ddl$,
      v_name, v_args, v_result, v_volatility, v_strict, v_name, v_call, v_deny);

    EXECUTE format(
      'COMMENT ON FUNCTION public.%I(%s) IS %L', v_name, v_ident,
      'Caller-only API wrapper: a client may ask only about itself (first argument = auth.uid()); '
      || 'SECURITY DEFINER functions (including definer triggers), service_role and cron may ask about '
      || 'anyone. A SECURITY INVOKER trigger or function runs as the client role and may ask only about '
      || 'auth.uid(); call private.' || v_name || ' directly when an invoker context needs a cross-user '
      || 'answer. Implementation: private.' || v_name || '. Do not replace this with a helper body.');

    -- Same EXECUTE grants as the implementation had (default privileges granted all three).
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon, authenticated, service_role',
                   v_name, v_ident);
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF has_function_privilege(v_role, v_oid, 'EXECUTE') THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO %I', v_name, v_ident, v_role);
      END IF;
    END LOOP;
  END LOOP;

  -- 3. Nested helper calls. The helper bodies call each other schema-qualified (public.<helper>(...)),
  --    which the search_path change above does not touch, so after the move each nested call would hop
  --    through the public wrapper (SECURITY INVOKER, SET search_path: not inlinable, GUC save/restore
  --    on every call, i.e. on every policy row). Regenerate each moved body with those calls pointed at
  --    private.<helper>. Still under search_path = '', so pg_get_functiondef prints every name
  --    schema-qualified and `CREATE OR REPLACE FUNCTION private.<name>` keeps the OID, owner,
  --    SECURITY DEFINER, proconfig and grants. Types such as public.app_role are not followed by '(',
  --    and no moved name has a second overload in public, so nothing can resolve to another function.
  SELECT string_agg(p.proname, '|') INTO v_names_alt
    FROM pg_proc p
   WHERE p.oid = ANY (v_all_oids);
  v_pattern := '\mpublic\.(' || v_names_alt || ')\s*\(';

  FOREACH v_oid IN ARRAY v_all_oids LOOP
    v_def := pg_get_functiondef(v_oid);
    IF v_def ~ v_pattern THEN
      EXECUTE regexp_replace(v_def, v_pattern, 'private.\1(', 'g');
    END IF;
  END LOOP;

  SELECT count(*) INTO v_left
    FROM unnest(v_all_oids) AS h(fn_oid)
   WHERE pg_get_functiondef(h.fn_oid) ~ v_pattern;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'private_role_helpers: % moved helper(s) still call a public wrapper', v_left;
  END IF;

  PERFORM set_config('search_path', v_old_path, true);

  -- Nothing may be left behind: no client-callable definer helper in public that takes a user id.
  SELECT count(*) INTO v_left
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.prosecdef
     AND p.proargnames[1] IN ('_user_id', 'p_user_id')
     AND (has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  IF v_left > 0 THEN
    RAISE EXCEPTION 'private_role_helpers: % client-callable SECURITY DEFINER (user id, ...) helper(s) remain in public', v_left;
  END IF;
END
$mig$;

-- 4. The moved helpers kept the ACL they had in public; a few still carried the built-in PUBLIC grant
--    (is_own_student, is_own_student_property, is_guardian_of_student, is_guardian_of_property on
--    2026-12-08). All of them also hold explicit anon / authenticated / service_role grants, which
--    stay, so no policy or wrapper loses access. Only roles that never query through these helpers
--    (they also lack USAGE on private) lose an implicit grant.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC;

DO $chk$
DECLARE
  v_open int;
BEGIN
  SELECT count(*) INTO v_open
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'private'
     AND has_function_privilege('public', p.oid, 'EXECUTE');
  IF v_open > 0 THEN
    RAISE EXCEPTION 'private_role_helpers: % function(s) in private are still executable by PUBLIC', v_open;
  END IF;
END
$chk$;

-- -----------------------------------------------------------------------------
-- "Resolved by Super Admin" label (web useResolvedByLabel, mobile resolvedBy queries).
-- They asked is_super_admin(<resolver>) about another user, which the wrapper now refuses. This
-- answers the same question only for a complaint the caller can already read: it runs as the caller
-- (SECURITY INVOKER), so the complaints read policies decide whether the row is visible at all.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_complaint_resolved_by_support(_complaint_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_resolver uuid;
BEGIN
  SELECT c.resolved_by INTO v_resolver
    FROM public.complaints c
   WHERE c.id = _complaint_id;
  RETURN v_resolver IS NOT NULL AND private.is_super_admin(v_resolver);
END
$$;

COMMENT ON FUNCTION public.fn_complaint_resolved_by_support(uuid) IS
  'True when a complaint the caller can read was resolved by a platform Super Admin (label "Hostylia support"). False when it was not, or the complaint is not visible.';
REVOKE ALL ON FUNCTION public.fn_complaint_resolved_by_support(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_resolved_by_support(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- complaint_comments author-role stamp (BEFORE INSERT OR UPDATE trigger, SECURITY INVOKER).
-- An invoker trigger runs as the client role, so calling the public wrapper about NEW.author_user_id
-- only works while every INSERT policy forces author_user_id = auth.uid(). Call the implementation
-- directly so the stamp does not depend on that policy detail. Stays SECURITY INVOKER (no new definer
-- surface): private.fn_complaint_comment_author_role is SECURITY DEFINER and authenticated keeps
-- EXECUTE on it plus USAGE on private. Body otherwise identical to 20261117090000.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_complaint_comment_set_author_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- whatever the client sent is discarded
    NEW.author_role := private.fn_complaint_comment_author_role(NEW.author_user_id, NEW.complaint_id);
  ELSE
    NEW.author_role := OLD.author_role;   -- immutable once written
  END IF;
  RETURN NEW;
END $$;

INSERT INTO public.backend_capabilities (key) VALUES ('BWR6') ON CONFLICT DO NOTHING;
