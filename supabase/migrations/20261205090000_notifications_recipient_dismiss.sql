-- Reading a notification in the bell now removes it: the recipient may delete their
-- own in-app notifications, and nothing else. Email / SMS / WhatsApp rows are
-- delivery records (no recipient_user_id, with notification_attempts history) and
-- stay untouched; other users' rows are never visible or deletable.
drop policy if exists "notifications recipient dismiss" on public.notifications;
create policy "notifications recipient dismiss"
  on public.notifications
  for delete
  to authenticated
  using (recipient_user_id = (select auth.uid()) and channel = 'IN_APP');
