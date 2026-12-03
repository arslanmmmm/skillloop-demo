-- 016_admin_only_photo_removal.sql — Only admins remove someone else's photo (3 Dec)
-- Run this in the Supabase SQL Editor after 015. Safe to re-run; it changes no
-- data and only makes the rule stricter.
--
-- 012 let teachers remove students' photos. After the iPhone test the owner
-- decided only admins may remove another person's photo. Everyone can still
-- remove their own (that uses the "own file" part of the storage policy, not
-- this function).

create or replace function public.can_moderate_avatar(owner_folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    owner_folder is distinct from (select auth.uid())::text
    and coalesce(
      (select p.is_admin from public.profiles p where p.id = (select auth.uid())),
      false
    )
$$;

revoke all on function public.can_moderate_avatar(text) from public, anon;
grant execute on function public.can_moderate_avatar(text) to authenticated;

create or replace function public.remove_avatar(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.can_moderate_avatar(target::text) then
    raise exception 'Only admins can remove someone else''s picture' using errcode = 'P0001';
  end if;
  update public.profiles set avatar_url = null where id = target;
end;
$$;

revoke all on function public.remove_avatar(uuid) from public, anon;
grant execute on function public.remove_avatar(uuid) to authenticated;

-- Check (as postgres in the SQL Editor auth.uid() is null, so this is false):
--   select public.can_moderate_avatar('00000000-0000-0000-0000-000000000000');
