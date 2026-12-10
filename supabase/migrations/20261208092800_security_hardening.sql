-- =============================================================================
-- Security hardening (production audit, 2026-12-09). Deploy after 20261208092700.
--
--   1. swap_allocation_bed: the live body lost its caller check (drift: it was replaced outside the
--      migrations) and anon / PUBLIC could execute it. Re-created from 20260821090000 with the check,
--      tightened to the allocations_edit permission the UI already gates on.
--   2. fn_retry_failed_notifications: callable by anon / PUBLIC (queues up to 200 internal
--      send-notification calls per request). Now service-role / cron only, and candidates are claimed
--      (row lock + lease) so overlapping runs cannot queue the same row twice.
--   3. complaints.resolved_by: clients could write any uuid into it (fake "Resolved by Super Admin"
--      label, and a super-admin oracle through fn_complaint_resolved_by_support). The database now
--      stamps it; the student/parent column guard also covers resolved_by / created_by; the support
--      label only answers for RESOLVED / CLOSED complaints.
--   4. advance_allocation_after_signing: no caller check. Only the signer, service role, or staff
--      with allocation rights in the agreement's tenant may advance.
--   5. fn_provision_tenant: PUBLIC / anon EXECUTE removed; hostel name bounded to 2-120 characters.
--   6. rate_limits: expired rows were never deleted. Bounded cleanup every 15 minutes (pg_cron).
--   7. receipts bucket: staff could overwrite / delete / plant issued receipt files. Write policies
--      dropped (only the service-role Edge Functions write receipts); bucket limited to HTML/PDF.
--   8. "kyc student self write": the tenant / property path segments are now bound to the student.
--
-- New SQL calls private.<helper>(...) directly (20261208092700); policies use (SELECT auth.uid()).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. swap_allocation_bed
-- -----------------------------------------------------------------------------
-- Body from 20260821090000 (row locks, same-property / same-bed / VACANT checks, three UPDATEs).
-- Authorization mirrors the allocations policies, which SECURITY DEFINER bypasses:
--   * HOSTEL_ADMIN of the allocation's tenant ("allocations admin all"), or
--   * a warden whose write scope covers both the old and the new bed AND who holds allocations_edit
--     for both scopes ("allocations warden update" USING / WITH CHECK; the UI gates "Change bed" on
--     allocations_edit, src/lib/allocation-access.ts), or
--   * the service role (no client path today; kept so the existing grant stays meaningful).
CREATE OR REPLACE FUNCTION public.swap_allocation_bed(p_allocation_id uuid, p_new_bed_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tenant_id uuid;
  v_property_id uuid;
  v_old_bed_id uuid;
  v_old_block_id uuid;
  v_new_tenant_id uuid;
  v_new_property_id uuid;
  v_new_block_id uuid;
  v_new_floor_id uuid;
  v_new_room_id uuid;
  v_new_bed_status text;
BEGIN
  -- Matches uidx_allocations_active_student's status list: only an allocation that is still "open"
  -- has a bed worth swapping.
  SELECT tenant_id, property_id, bed_id, block_id
    INTO v_tenant_id, v_property_id, v_old_bed_id, v_old_block_id
    FROM public.allocations
   WHERE id = p_allocation_id
     AND status IN ('PENDING_AGREEMENT','PENDING_PAYMENT','ACTIVE','NOTICE_GIVEN','MOVE_OUT_INSPECTION')
     AND deleted_at IS NULL
   FOR UPDATE;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Allocation not found or no longer open';
  END IF;

  SELECT tenant_id, property_id, block_id, floor_id, room_id, status
    INTO v_new_tenant_id, v_new_property_id, v_new_block_id, v_new_floor_id, v_new_room_id, v_new_bed_status
    FROM public.beds
   WHERE id = p_new_bed_id AND deleted_at IS NULL
   FOR UPDATE;

  IF v_new_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Bed not found';
  END IF;

  IF NOT (
    public.fn_is_service_role()
    OR (
      v_uid IS NOT NULL
      AND (
        private.has_tenant_role(v_uid, v_tenant_id, 'HOSTEL_ADMIN')
        OR (
          private.can_edit_allocations(v_uid, v_tenant_id, v_property_id, v_old_block_id)
          AND private.can_edit_allocations(v_uid, v_new_tenant_id, v_new_property_id, v_new_block_id)
          AND private.warden_can_write_scope(v_uid, v_tenant_id, v_property_id, v_old_block_id)
          AND private.warden_can_write_scope(v_uid, v_new_tenant_id, v_new_property_id, v_new_block_id)
        )
      )
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized to swap this allocation''s bed' USING ERRCODE = '42501';
  END IF;

  IF v_new_tenant_id <> v_tenant_id OR v_new_property_id <> v_property_id THEN
    RAISE EXCEPTION 'Bed does not belong to the same property as the allocation';
  END IF;
  IF p_new_bed_id = v_old_bed_id THEN
    RAISE EXCEPTION 'Student is already assigned to this bed';
  END IF;
  IF v_new_bed_status <> 'VACANT' THEN
    RAISE EXCEPTION 'Bed is not vacant';
  END IF;

  UPDATE public.allocations
     SET bed_id = p_new_bed_id,
         block_id = v_new_block_id,
         floor_id = v_new_floor_id,
         room_id = v_new_room_id
   WHERE id = p_allocation_id;

  UPDATE public.beds SET status = 'VACANT' WHERE id = v_old_bed_id;
  UPDATE public.beds SET status = 'OCCUPIED' WHERE id = p_new_bed_id;
END;
$$;

REVOKE ALL ON FUNCTION public.swap_allocation_bed(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.swap_allocation_bed(uuid, uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. fn_retry_failed_notifications (pg_cron 'retry-failed-notifications', runs as postgres)
-- -----------------------------------------------------------------------------
-- Same eligibility as 20260826104841 (FAILED, not IN_APP, backoff elapsed, created in the last 48 h,
-- fewer than 5 attempts). Changes:
--   * exhausted rows are filtered in the query, so they no longer take the 200 slots every run;
--   * candidates are locked FOR UPDATE SKIP LOCKED and leased (scheduled_for pushed 5 minutes ahead)
--     before the HTTP call is queued, so an overlapping run cannot queue the same row again. The status
--     stays FAILED: send-notification's retry mode claims the row itself and, on failure, sets its own
--     scheduled_for backoff (which replaces the lease). If the HTTP call never arrives, the row is
--     eligible again once the lease passes.
CREATE OR REPLACE FUNCTION public.fn_retry_failed_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  n record;
  v_count int := 0;
  MAX_ATTEMPTS constant int := 5;
  MAX_AGE constant interval := interval '48 hours';
  CLAIM_LEASE constant interval := interval '5 minutes';
BEGIN
  FOR n IN
    SELECT nt.id
      FROM public.notifications nt
     WHERE nt.status = 'FAILED'
       AND nt.channel <> 'IN_APP'
       AND nt.scheduled_for <= now()
       AND nt.created_at >= now() - MAX_AGE
       AND (SELECT count(*) FROM public.notification_attempts na
             WHERE na.notification_id = nt.id) < MAX_ATTEMPTS
     ORDER BY nt.scheduled_for
     LIMIT 200
       FOR UPDATE OF nt SKIP LOCKED
  LOOP
    UPDATE public.notifications
       SET scheduled_for = now() + CLAIM_LEASE
     WHERE id = n.id
       AND status = 'FAILED';
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    PERFORM public.fn_retry_notification(n.id);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END
$function$;

COMMENT ON FUNCTION public.fn_retry_failed_notifications() IS
  'Cron worker (pg_cron retry-failed-notifications, every 10 minutes; service role only). Retries FAILED SMS/WhatsApp/Email notifications created within the last 48 hours whose backoff has elapsed and that have fewer than 5 attempts, via fn_retry_notification. Each row is locked and leased for 5 minutes before the call is queued so overlapping runs cannot send it twice.';

-- The cron job runs as postgres (the owner), so it keeps working.
REVOKE ALL ON FUNCTION public.fn_retry_failed_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_retry_failed_notifications() TO service_role;

-- -----------------------------------------------------------------------------
-- 3. complaints.resolved_by is maintained by the database
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER on purpose: a SECURITY DEFINER trigger always sees its owner as current_user, so it
-- could not tell a client write from a trusted one.
--   * INSERT from a client: resolved_by is cleared (a new complaint has not been resolved).
--   * UPDATE that enters RESOLVED: resolved_by = the acting user (auth.uid()); trusted callers without
--     a JWT user (service role, cron) keep the value they wrote.
--   * any other client UPDATE: resolved_by cannot change.
-- Trusted callers (definer RPCs such as fn_admin_update_complaint, service_role, postgres) pass
-- through; they already write auth.uid() / the acting user, as do the web server functions and the
-- mobile staff mutation (resolved_by = the signed-in user when resolving).
CREATE OR REPLACE FUNCTION public.fn_complaint_stamp_resolved_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_client boolean := current_user IN ('anon', 'authenticated');
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_client THEN
      NEW.resolved_by := NULL;
    END IF;
  ELSIF NEW.status = 'RESOLVED' AND OLD.status IS DISTINCT FROM 'RESOLVED' THEN
    NEW.resolved_by := COALESCE(auth.uid(), NEW.resolved_by);
  ELSIF v_client THEN
    NEW.resolved_by := OLD.resolved_by;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_complaint_stamp_resolved_by() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_complaints_stamp_resolved_by ON public.complaints;
CREATE TRIGGER trg_complaints_stamp_resolved_by
  BEFORE INSERT OR UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.fn_complaint_stamp_resolved_by();

-- Student / parent column guard: body identical to 20261208090800 plus resolved_by and created_by.
-- (trg_complaints_guard_self_update fires before trg_complaints_stamp_resolved_by, so a student or
-- parent who sends resolved_by gets the explicit error rather than a silent reset.)
CREATE OR REPLACE FUNCTION public.fn_complaints_guard_self_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_valid_reopen boolean;
  v_is_discard boolean;
BEGIN
  IF public.fn_is_acting_as_student_only(NEW.tenant_id) THEN
    v_is_valid_reopen :=
      OLD.status IN ('RESOLVED', 'CLOSED')
      AND NEW.status = 'REOPENED'
      AND OLD.reopen_until IS NOT NULL
      AND now() <= OLD.reopen_until;

    -- fn_discard_own_failed_complaint: the creator soft-deletes their own brand-new complaint.
    v_is_discard :=
      coalesce(current_setting('hostylia.discard_complaint_id', true), '') = NEW.id::text
      AND OLD.deleted_at IS NULL
      AND NEW.deleted_at IS NOT NULL
      AND OLD.created_by IS NOT NULL
      AND OLD.created_by = auth.uid()
      AND OLD.created_at > now() - interval '10 minutes';

    -- Students may only edit description, title, priority (downgrade), attachments;
    -- or reopen their own RESOLVED/CLOSED complaint within the 48h reopen window.
    IF NEW.tenant_id            IS DISTINCT FROM OLD.tenant_id
    OR NEW.property_id          IS DISTINCT FROM OLD.property_id
    OR NEW.block_id             IS DISTINCT FROM OLD.block_id
    OR NEW.student_id           IS DISTINCT FROM OLD.student_id
    OR NEW.complaint_number     IS DISTINCT FROM OLD.complaint_number
    OR NEW.category_id          IS DISTINCT FROM OLD.category_id
    OR (NEW.status IS DISTINCT FROM OLD.status AND NOT v_is_valid_reopen)
    OR NEW.assigned_to          IS DISTINCT FROM OLD.assigned_to
    OR NEW.assigned_at          IS DISTINCT FROM OLD.assigned_at
    OR NEW.resolved_at          IS DISTINCT FROM OLD.resolved_at
    OR NEW.resolved_by          IS DISTINCT FROM OLD.resolved_by
    OR NEW.resolution_summary   IS DISTINCT FROM OLD.resolution_summary
    OR NEW.closed_at            IS DISTINCT FROM OLD.closed_at
    OR NEW.sla_due_at           IS DISTINCT FROM OLD.sla_due_at
    OR NEW.sla_breached_at      IS DISTINCT FROM OLD.sla_breached_at
    OR NEW.reopen_until         IS DISTINCT FROM OLD.reopen_until
    OR NEW.created_by           IS DISTINCT FROM OLD.created_by
    OR (NEW.deleted_at          IS DISTINCT FROM OLD.deleted_at AND NOT v_is_discard)
    OR (NEW.deleted_by          IS DISTINCT FROM OLD.deleted_by AND NOT v_is_discard)
    THEN
      RAISE EXCEPTION 'Students may not modify staff-controlled complaint columns';
    END IF;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_complaints_guard_self_update() FROM PUBLIC, anon, authenticated;

-- "Resolved by Super Admin" label: only a complaint that was actually resolved carries a resolver.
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
   WHERE c.id = _complaint_id
     AND c.status IN ('RESOLVED', 'CLOSED')
     AND c.resolved_at IS NOT NULL;
  RETURN v_resolver IS NOT NULL AND private.is_super_admin(v_resolver);
END
$$;

COMMENT ON FUNCTION public.fn_complaint_resolved_by_support(uuid) IS
  'True when a RESOLVED/CLOSED complaint the caller can read was resolved by a platform Super Admin (label "Hostylia support"). False when it was not, it is not resolved, or the complaint is not visible.';
REVOKE ALL ON FUNCTION public.fn_complaint_resolved_by_support(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_resolved_by_support(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. advance_allocation_after_signing
-- -----------------------------------------------------------------------------
-- Callers (web acceptAgreementClickwrap, Edge accept-agreement) run it with the signing student's JWT
-- right after setting signed_by_user_id = auth.uid(), so the signer check keeps them working.
CREATE OR REPLACE FUNCTION public.advance_allocation_after_signing(p_agreement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_alloc_id uuid;
  v_signer uuid;
  v_tenant uuid;
  v_property uuid;
  v_block uuid;
BEGIN
  SELECT a.allocation_id, a.signed_by_user_id, a.tenant_id, a.property_id, al.block_id
    INTO v_alloc_id, v_signer, v_tenant, v_property, v_block
    FROM public.agreements a
    LEFT JOIN public.allocations al ON al.id = a.allocation_id
   WHERE a.id = p_agreement_id
     AND a.status = 'SIGNED';

  IF v_alloc_id IS NULL THEN
    RETURN;
  END IF;

  IF NOT (
    public.fn_is_service_role()
    OR (
      v_uid IS NOT NULL
      AND (
        v_signer = v_uid
        OR private.has_tenant_role(v_uid, v_tenant, 'HOSTEL_ADMIN')
        OR private.can_edit_allocations(v_uid, v_tenant, v_property, v_block)
      )
    )
  ) THEN
    RAISE EXCEPTION 'Not authorized to advance this allocation' USING ERRCODE = '42501';
  END IF;

  UPDATE public.allocations
     SET status = 'PENDING_PAYMENT'
   WHERE id = v_alloc_id
     AND status = 'PENDING_AGREEMENT';
END;
$$;

REVOKE ALL ON FUNCTION public.advance_allocation_after_signing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_allocation_after_signing(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. fn_provision_tenant (self-serve signup; web post-login calls it with the user's JWT)
-- -----------------------------------------------------------------------------
-- Body identical to the live definition except: the hostel name must be 2-120 characters after
-- trimming (the web signup schema's own bounds, src/schemas/auth.ts) and is stored trimmed.
-- One tenant per user is already enforced by the existing-HOSTEL_ADMIN early return.
CREATE OR REPLACE FUNCTION public.fn_provision_tenant(p_hostel_name text)
RETURNS TABLE(tenant_id uuid, already_existed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing_tenant_id uuid;
  v_tenant_id uuid;
  v_plan_id uuid;
  v_name text := btrim(p_hostel_name);
  v_base_slug text;
  v_slug text;
  v_suffix int := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT ra.tenant_id INTO v_existing_tenant_id
  FROM public.role_assignments ra
  WHERE ra.user_id = v_user_id AND ra.role = 'HOSTEL_ADMIN' AND ra.is_active = true
  LIMIT 1;

  IF v_existing_tenant_id IS NOT NULL THEN
    RETURN QUERY SELECT v_existing_tenant_id, true;
    RETURN;
  END IF;

  IF v_name IS NULL OR v_name = '' THEN
    RAISE EXCEPTION 'hostel_name is required';
  END IF;
  IF char_length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'hostel_name must be 2-120 characters' USING ERRCODE = '22023';
  END IF;

  v_base_slug := lower(regexp_replace(v_name, '[^a-zA-Z0-9]+', '-', 'g'));
  v_base_slug := btrim(v_base_slug, '-');
  IF v_base_slug = '' THEN v_base_slug := 'hostel'; END IF;
  v_slug := v_base_slug;
  WHILE EXISTS (SELECT 1 FROM public.tenants WHERE slug = v_slug) LOOP
    v_suffix := v_suffix + 1;
    v_slug := v_base_slug || '-' || v_suffix::text;
  END LOOP;

  SELECT id INTO v_plan_id FROM public.plans WHERE is_active = true ORDER BY price_paise ASC NULLS LAST LIMIT 1;
  IF v_plan_id IS NULL THEN
    RAISE EXCEPTION 'No active plan configured — contact support';
  END IF;

  INSERT INTO public.tenants (slug, display_name, status, onboarding_status)
  VALUES (v_slug, v_name, 'TRIAL', 'IN_PROGRESS')
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.organizations (tenant_id, name)
  VALUES (v_tenant_id, v_name);

  INSERT INTO public.subscriptions (tenant_id, plan_id, status, starts_at, trial_ends_at, current_period_start, current_period_end)
  SELECT v_tenant_id, p.id, 'TRIAL', now(), now() + (p.trial_days || ' days')::interval,
         now(), now() + (p.trial_days || ' days')::interval
  FROM public.plans p WHERE p.id = v_plan_id;

  INSERT INTO public.role_assignments (tenant_id, user_id, role, is_active, granted_at)
  VALUES (v_tenant_id, v_user_id, 'HOSTEL_ADMIN', true, now());

  INSERT INTO public.tenant_memberships (tenant_id, user_id, status, joined_at)
  VALUES (v_tenant_id, v_user_id, 'ACTIVE', now());

  RETURN QUERY SELECT v_tenant_id, false;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_provision_tenant(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_provision_tenant(text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. rate_limits cleanup (pg_cron, bounded batches; same pattern as fn_cleanup_background_jobs)
-- -----------------------------------------------------------------------------
-- Rows are matched by (bucket_key, window_start) and expire at the end of their window, so a row an
-- hour past expires_at can never be counted again. Uses idx_rate_limits_expires.
-- SECURITY INVOKER: the cron job runs as postgres (owner, BYPASSRLS); no client may call it.
CREATE OR REPLACE FUNCTION public.fn_cleanup_rate_limits()
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.rate_limits
   WHERE id IN (
     SELECT id FROM public.rate_limits
      WHERE expires_at < now() - interval '1 hour'
      LIMIT 50000
   );
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END $$;

REVOKE ALL ON FUNCTION public.fn_cleanup_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cleanup_rate_limits() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rate-limits-cleanup') THEN
    PERFORM cron.unschedule('rate-limits-cleanup');
  END IF;
  PERFORM cron.schedule('rate-limits-cleanup', '*/15 * * * *',
                        $cmd$SELECT public.fn_cleanup_rate_limits();$cmd$);
END $$;

-- -----------------------------------------------------------------------------
-- 7. receipts bucket: issued receipts are immutable for clients
-- -----------------------------------------------------------------------------
-- The only writer is the service-role Edge Function helper (supabase/functions/_shared/receipt.ts,
-- upload with upsert, contentType text/html), which bypasses RLS. No web or mobile code writes to this
-- bucket. Read policies (receipts_finance_select, receipts_student_parent_select) are unchanged.
DROP POLICY IF EXISTS receipts_finance_write ON storage.objects;
DROP POLICY IF EXISTS receipts_finance_update ON storage.objects;
DROP POLICY IF EXISTS receipts_finance_delete ON storage.objects;

UPDATE storage.buckets
   SET allowed_mime_types = ARRAY['text/html', 'application/pdf'],
       file_size_limit = 2097152   -- 2 MiB; rendered HTML receipts are a few KB and embed no images
 WHERE id = 'receipts';

-- -----------------------------------------------------------------------------
-- 8. "kyc student self write": bind every path segment to the student row
-- -----------------------------------------------------------------------------
-- Path: {tenant_id}/{property_id}/students/{student_id}/{TYPE}/{file} (web KycUploadForm, mobile
-- features/student/kyc/upload.ts, checked again by fn_register_kyc_document). No segment-count limit:
-- both clients put a document-type folder under the student folder. Compared as text, so a malformed
-- segment makes THIS policy return false instead of raising a uuid cast error (same as the
-- complaint-media policies). The INSERT as a whole can still raise 22P02 on a malformed path: Postgres
-- ORs every permissive INSERT policy, and "kyc/agreements admin all" casts segment [1] to uuid. Either
-- way the upload is refused.
-- The read policy is unchanged: it only ever matches files under the student's own id.
DROP POLICY IF EXISTS "kyc student self write" ON storage.objects;
CREATE POLICY "kyc student self write" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kyc-documents'
    AND (storage.foldername(name))[3] = 'students'
    AND EXISTS (
      SELECT 1
        FROM public.students s
       WHERE s.id::text = (storage.foldername(name))[4]
         AND s.tenant_id::text = (storage.foldername(name))[1]
         AND s.property_id::text = (storage.foldername(name))[2]
         AND s.profile_id = (SELECT auth.uid())
    )
  );
