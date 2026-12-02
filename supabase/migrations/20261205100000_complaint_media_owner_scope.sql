-- complaint-media: scope student access to the complaint folder they own.
--
-- Paths are {tenant_id}/{property_id}/{complaint_id}/{file}. The old student
-- policies only checked the tenant and property folders, so any student in the
-- same property could list, sign and download every other student's complaint
-- photos (including anonymous complaints), and could upload into another
-- student's complaint folder. Both now also require the third folder to be a
-- complaint the caller may see (read) or edit (upload), using the same helpers
-- the complaints / documents RLS uses. Staff read policy is unchanged.

drop policy if exists "complaint-media student read own" on storage.objects;
create policy "complaint-media student read own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'complaint-media'
    and exists (
      select 1
      from public.complaints c
      where c.id::text = (storage.foldername(objects.name))[3]
        and c.tenant_id::text = (storage.foldername(objects.name))[1]
        and c.property_id::text = (storage.foldername(objects.name))[2]
        and c.deleted_at is null
        and public.can_student_view_complaints((select auth.uid()), c.student_id)
    )
  );

drop policy if exists "complaint-media student insert own" on storage.objects;
create policy "complaint-media student insert own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'complaint-media'
    and exists (
      select 1
      from public.complaints c
      where c.id::text = (storage.foldername(objects.name))[3]
        and c.tenant_id::text = (storage.foldername(objects.name))[1]
        and c.property_id::text = (storage.foldername(objects.name))[2]
        and c.deleted_at is null
        and public.can_student_edit_complaints((select auth.uid()), c.student_id)
    )
  );
