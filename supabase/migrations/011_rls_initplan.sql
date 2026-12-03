-- 011_rls_initplan.sql — Fix Security Advisor / Performance Advisor warnings
-- "Auth RLS Initialization Plan" (pilot test, 22 Nov, item 6)
-- Run this in the Supabase SQL Editor after 010. Safe to re-run; it keeps your data.
--
-- `auth.uid()` in a policy is called again for every row. Written as
-- `(select auth.uid())`, Postgres calls it once per query. The result is the
-- same user id, so who may read or write what does NOT change.
--
-- Instead of retyping every policy (and risking a typo that weakens one), this
-- takes each live policy in the public schema and rewrites only that call with
-- ALTER POLICY. Roles, command (select/insert/…) and every other condition stay
-- exactly as they are. Policies already in the new form are left alone.
--
-- BEFORE running, save the current policies (Results → Download CSV):
--   select tablename, policyname, cmd, roles, qual, with_check
--   from pg_policies where schemaname = 'public' order by 1, 2;
-- AFTER running, run the same query: the only difference should be
-- auth.uid() → ( SELECT auth.uid() AS uid).

do $$
declare
  pol record;
  -- How Postgres prints an already wrapped call; protected from double wrapping.
  wrapped constant text := '( SELECT auth.uid() AS uid)';
  marker constant text := '__skillloop_uid__';
  new_qual text;
  new_check text;
  stmt text;
begin
  for pol in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        replace(coalesce(qual, ''), wrapped, '') like '%auth.uid()%'
        or replace(coalesce(with_check, ''), wrapped, '') like '%auth.uid()%'
      )
  loop
    new_qual := replace(replace(replace(pol.qual, wrapped, marker), 'auth.uid()', '(select auth.uid())'), marker, wrapped);
    new_check := replace(replace(replace(pol.with_check, wrapped, marker), 'auth.uid()', '(select auth.uid())'), marker, wrapped);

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

-- Check: this should return no rows.
--   select tablename, policyname from pg_policies
--   where schemaname = 'public'
--     and (replace(coalesce(qual, ''), '( SELECT auth.uid() AS uid)', '') like '%auth.uid()%'
--       or replace(coalesce(with_check, ''), '( SELECT auth.uid() AS uid)', '') like '%auth.uid()%');
