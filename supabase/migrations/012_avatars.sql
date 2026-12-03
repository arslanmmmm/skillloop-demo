-- 012_avatars.sql — Profile pictures (pilot test, 22 Nov, item 5)
-- Run this in the Supabase SQL Editor after 011. Safe to re-run; it keeps your data.
--
-- * Pictures live in a PRIVATE Storage bucket `avatars` at <user_id>/avatar.<ext>.
--   Only signed-in users can read them (the app uses short-lived signed links);
--   nobody can open them without signing in.
-- * The bucket itself only accepts jpeg/png/webp up to 2 MB, so GIFs, videos
--   and big files are refused by Supabase even if someone skips the app.
-- * Students upload, replace and delete only their own picture.
-- * Teachers can remove a student's picture and admins anyone's (e.g. after a
--   report); the profile then shows initials again.

-- 1. Where the picture is: '<user_id>/avatar.<ext>?v=<version>' or null.
--    The check stops anyone pointing their profile at another person's file.
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
alter table public.profiles
  add constraint profiles_avatar_url_check
  check (
    avatar_url is null
    or avatar_url ~ ('^' || id::text || '/avatar\.(jpg|png|webp)(\?v=[0-9]{1,15})?$')
  );

-- 2. The bucket: private, images only, 2 MB max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 3. Who may remove someone else's picture: admins anyone's, teachers only
--    students' (not another teacher's). Runs with owner rights to read roles.
create or replace function public.can_moderate_avatar(owner_folder text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with target as (
    -- CASE keeps a non-uuid folder name from raising an error.
    select case
      when owner_folder ~ '^[0-9a-fA-F-]{36}$' then owner_folder::uuid
    end as id
  )
  select
    coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false)
    or (
      public.is_teacher()
      and exists (
        select 1 from public.profiles p, target t
        where p.id = t.id and p.role <> 'teacher' and not p.is_admin
          and p.id <> (select auth.uid())
      )
    )
$$;

-- An older draft took a uuid; keep only the text version.
drop function if exists public.can_moderate_avatar(uuid);
revoke all on function public.can_moderate_avatar(text) from public, anon;
grant execute on function public.can_moderate_avatar(text) to authenticated;

-- 4. Storage rules. File names must be exactly <my id>/avatar.<jpg|png|webp>.
drop policy if exists "avatars read signed in" on storage.objects;
create policy "avatars read signed in"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'avatars');

drop policy if exists "avatars insert own" on storage.objects;
create policy "avatars insert own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and name ~ ('^' || (select auth.uid())::text || '/avatar\.(jpg|png|webp)$')
  );

drop policy if exists "avatars update own" on storage.objects;
create policy "avatars update own"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (
    bucket_id = 'avatars'
    and name ~ ('^' || (select auth.uid())::text || '/avatar\.(jpg|png|webp)$')
  );

drop policy if exists "avatars delete own or moderator" on storage.objects;
create policy "avatars delete own or moderator"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.can_moderate_avatar((storage.foldername(name))[1])
    )
  );

-- 5. Teachers/admins clear a student's picture from their profile (the app
--    deletes the file first through Storage). Students clear their own with a
--    normal profile update.
create or replace function public.remove_avatar(target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_moderate_avatar(target::text) then
    raise exception 'Only teachers can remove a student''s picture' using errcode = 'P0001';
  end if;
  update public.profiles set avatar_url = null where id = target;
end;
$$;

revoke all on function public.remove_avatar(uuid) from public, anon;
grant execute on function public.remove_avatar(uuid) to authenticated;

notify pgrst, 'reload schema';
