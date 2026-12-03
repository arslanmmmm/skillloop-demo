-- 013_policy_tuning.sql — Database review follow-ups (3 Dec)
-- Run this in the Supabase SQL Editor after 011 (before or after 012).
-- Safe to re-run; it changes no data and removes nothing.
--
-- 1. is_teacher() and is_admin() run with the owner's rights. Their bodies
--    already name every table with its schema (public.profiles, auth.uid()),
--    so an empty search_path changes nothing for them but stops anyone who
--    could create objects in `public` from shadowing what they call.
alter function public.is_teacher() set search_path = '';
alter function public.is_admin() set search_path = '';

-- 2. Same idea as 011, for the teacher/admin checks inside policies:
--    `is_teacher()` runs once per row (each time looking up the profile);
--    `(select public.is_teacher())` runs once per query. Same result, so who
--    may read or write what does NOT change. Only the call text is rewritten;
--    roles, commands and every other condition stay as they are.
--
--    BEFORE running, save the policies (Results → Download CSV):
--      select tablename, policyname, cmd, roles, qual, with_check
--      from pg_policies where schemaname = 'public' order by 1, 2;
do $$
declare
  pol record;
  fn text;
  -- How Postgres prints an already wrapped call (protected from double wrapping).
  wrapped text;
  marker constant text := '__skillloop_fn__';
  new_qual text;
  new_check text;
  stmt text;
begin
  for pol in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
  loop
    new_qual := pol.qual;
    new_check := pol.with_check;
    foreach fn in array array['is_teacher', 'is_admin'] loop
      wrapped := format('( SELECT %s() AS %s)', fn, fn);
      new_qual := replace(replace(replace(replace(new_qual, wrapped, marker),
        'public.' || fn || '()', fn || '()'), fn || '()', format('(select public.%s())', fn)), marker, wrapped);
      new_check := replace(replace(replace(replace(new_check, wrapped, marker),
        'public.' || fn || '()', fn || '()'), fn || '()', format('(select public.%s())', fn)), marker, wrapped);
    end loop;

    continue when new_qual is not distinct from pol.qual
      and new_check is not distinct from pol.with_check;

    stmt := format('alter policy %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
    if new_qual is not null then
      stmt := stmt || format(' using (%s)', new_qual);
    end if;
    if new_check is not null then
      stmt := stmt || format(' with check (%s)', new_check);
    end if;
    raise notice '%', stmt;
    execute stmt;
  end loop;
end;
$$;

-- 3. The helper's side of the Help page: requests sent to me, newest first.
create index if not exists help_requests_helper_recent_idx
  on public.help_requests (helper_id, created_at desc);

analyze public.help_requests;

-- Check (should return no rows):
--   select tablename, policyname from pg_policies
--   where schemaname = 'public'
--     and (replace(replace(coalesce(qual, '') || coalesce(with_check, ''),
--            '( SELECT is_teacher() AS is_teacher)', ''), '( SELECT is_admin() AS is_admin)', '')
--          ~ '(is_teacher|is_admin)\(\)');
