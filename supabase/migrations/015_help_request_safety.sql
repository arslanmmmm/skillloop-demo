-- 015_help_request_safety.sql — Restore the 006 help-request safety check (found 3 Dec)
-- Run this in the Supabase SQL Editor after 014. Safe to re-run; it changes no
-- data and only makes the rules stricter.
--
-- supabase/checks/verify_safety_rules.sql showed that production does not have
-- the 006 version of check_help_request_safety (or its trigger). With 006 the
-- database itself refuses a help request when:
--   * the sender is a teacher (teachers answer requests, they never contact a
--     student first);
--   * the helper's teacher account is still waiting for approval;
--   * the helper does not teach (offer) that subject;
--   * either student has blocked the other.
-- The app already hides these cases, but only the database rule stops someone
-- calling the API directly. This file installs the 006 function unchanged and
-- (re)creates the trigger from 004 that runs it.

create or replace function public.check_help_request_safety()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if me is not null and me <> new.requester_id then
      return new;
    end if;
    if exists (
      select 1 from public.profiles p where p.id = new.requester_id and p.role = 'teacher'
    ) then
      raise exception 'Teachers answer help requests but cannot send them' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.profiles p
      where p.id = new.helper_id and p.role <> 'teacher' and p.requested_role = 'teacher'
    ) then
      raise exception 'This help request is not available' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.user_subjects s
      where s.user_id = new.helper_id and s.subject = new.subject and s.kind = 'offer'
    ) then
      raise exception 'This student does not teach that subject' using errcode = 'P0001';
    end if;
  elsif not (old.status = 'pending' and new.status = 'accepted')
    or (me is not null and me <> old.helper_id) then
    return new;
  end if;

  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = new.requester_id and b.blocked_id = new.helper_id)
       or (b.blocker_id = new.helper_id and b.blocked_id = new.requester_id)
  ) then
    raise exception 'This help request is not available' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.check_help_request_safety() from public, anon, authenticated;

drop trigger if exists help_requests_safety on public.help_requests;
create trigger help_requests_safety
  before insert or update on public.help_requests
  for each row execute function public.check_help_request_safety();

-- Check: run supabase/checks/verify_safety_rules.sql again; the 006 line
-- should now show ✅.
