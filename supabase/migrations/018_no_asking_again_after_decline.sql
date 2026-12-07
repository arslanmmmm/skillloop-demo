-- 018_no_asking_again_after_decline.sql — Decline rule in the database (7 Dec)
-- Run this in the Supabase SQL Editor after 017. Safe to re-run; it changes no
-- data and only makes the rules stricter.
--
-- Rule: after a helper declines a request, the student cannot send that helper
-- another request in the same subject, so nobody is pestered after saying no.
-- Until now only the app checked this, by looking at the student's past
-- requests. Since bug #54 the app loads only the newest 30 finished requests,
-- so an older "no" was missed and the Ask button came back. Now the database
-- refuses it, whatever the app has loaded.
--
-- This is the 015 version of check_help_request_safety() with one extra check
-- (marked 018); everything else is unchanged. The trigger from 015 keeps
-- running it, so no trigger change is needed.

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
    -- 018: after a "no", the student cannot ask that helper again in that
    -- subject (nobody is pestered after saying no). Before 018 only the app
    -- checked this, and since bug #54 it only sees the newest 30 finished
    -- requests.
    if exists (
      select 1 from public.help_requests r
      where r.requester_id = new.requester_id
        and r.helper_id = new.helper_id
        and r.subject = new.subject
        and r.status = 'declined'
    ) then
      raise exception 'This helper declined your earlier request in this subject, so you cannot ask them again.'
        using errcode = 'P0001';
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

-- Finds an earlier "no" quickly (only declined rows are in this index).
create index if not exists help_requests_declined_idx
  on public.help_requests (requester_id, helper_id, subject)
  where status = 'declined';

-- Check: run supabase/checks/verify_safety_rules.sql again; the 018 line
-- should show ✅.
