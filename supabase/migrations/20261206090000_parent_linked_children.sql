-- Parent app: list the caller's linked children even when the hostel has
-- turned off "view child profile" for that link.
--
-- The parent app used to build its child list by joining students with
-- `students!inner(...)`. The `students parent read` policy also requires
-- can_guardian_view_child_profile, so a child whose profile view was turned off
-- silently vanished from the list (instead of showing "not enabled"), taking
-- every other permitted section (attendance, fees, ...) with it.
--
-- This function returns only the minimum needed to show and select a child —
-- id, name, tenant, property and property name — for the caller's own active
-- links where both the link and the guardian account have portal access on.
-- Everything else about the student (status, photo, admission number, room) is
-- still read through the normal RLS-protected tables, so it stays hidden when
-- the profile flag is off.

create or replace function public.fn_parent_linked_children()
returns table (
  link_id uuid,
  guardian_id uuid,
  student_id uuid,
  student_name text,
  tenant_id uuid,
  property_id uuid,
  property_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select sg.id, sg.guardian_id, s.id, s.full_name, s.tenant_id, s.property_id, p.name
  from public.student_guardians sg
  join public.guardians g on g.id = sg.guardian_id
  join public.students s on s.id = sg.student_id
  left join public.properties p on p.id = s.property_id
  where g.profile_id = (select auth.uid())
    and g.deleted_at is null
    and g.portal_access_enabled is true
    and sg.unlinked_at is null
    and sg.portal_access_enabled is true
    and s.deleted_at is null
  order by sg.is_primary desc nulls last, s.full_name;
$$;

revoke all on function public.fn_parent_linked_children() from public, anon;
grant execute on function public.fn_parent_linked_children() to authenticated;
