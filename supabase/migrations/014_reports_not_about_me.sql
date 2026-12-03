-- 014_reports_not_about_me.sql — Restore a safety rule from 006 (found 3 Dec)
-- Run this in the Supabase SQL Editor after 013. Safe to re-run; it changes
-- no data and only makes access stricter.
--
-- Comparing the live policies with the repo showed that the two report
-- policies on production are still the older version: any teacher could read
-- and close every report, including reports about themselves (so they could
-- learn which student reported them). 006 meant to prevent that:
--   * a student sees their own reports;
--   * a teacher sees and handles reports, except ones about themselves
--     (another teacher or an admin handles those).
-- Written in the fast form from 011/013: (select ...) runs once per query.

drop policy if exists "reports select own or teacher" on public.reports;
create policy "reports select own or teacher"
  on public.reports for select
  to authenticated
  using (
    reporter_id = (select auth.uid())
    or (
      (select public.is_teacher())
      and reported_user_id is distinct from (select auth.uid())
    )
  );

drop policy if exists "reports teacher update" on public.reports;
create policy "reports teacher update"
  on public.reports for update
  to authenticated
  using (
    (select public.is_teacher())
    and reported_user_id is distinct from (select auth.uid())
  )
  with check (
    (select public.is_teacher())
    and reported_user_id is distinct from (select auth.uid())
  );

-- Check: both policies should mention reported_user_id.
--   select policyname, qual from pg_policies
--   where schemaname = 'public' and tablename = 'reports' order by 1;
