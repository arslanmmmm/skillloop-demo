-- 010_rating_summary_invoker.sql — Fix Security Advisor CRITICAL
-- "Security Definer View public.helper_rating_summary" (pilot test, 22 Nov, item 6)
-- Run this in the Supabase SQL Editor after 009. Safe to re-run; it keeps your data.
--
-- Why not just `security_invoker = true`? Students can only read ratings they
-- gave or received (RLS on help_ratings), so the view would then average only
-- those rows and everyone else's helper rating would disappear.
--
-- Instead, the averaging moves into a function that runs with its owner's
-- rights and returns ONLY the aggregates (helper, average, count) — never
-- individual ratings or comments. It lives in a `private` schema, which the
-- Supabase API does not expose, so it cannot be called directly over REST.
-- The public view keeps its name and columns, so the app needs no change, and
-- now runs with the caller's rights (security_invoker), which clears the warning.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.helper_rating_summary()
returns table (helper_id uuid, average numeric, ratings integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    r.helper_id,
    round(avg(r.rating)::numeric, 1) as average,
    count(*)::integer as ratings
  from public.help_ratings r
  group by r.helper_id
$$;

revoke all on function private.helper_rating_summary() from public, anon;
grant execute on function private.helper_rating_summary() to authenticated;

-- Same name and columns as before; only signed-in users can read it.
create or replace view public.helper_rating_summary
with (security_invoker = true) as
select helper_id, average, ratings
from private.helper_rating_summary();

revoke all on public.helper_rating_summary from anon, public;
grant select on public.helper_rating_summary to authenticated;

notify pgrst, 'reload schema';

-- Check (should list each helper once with their average, as before):
--   select * from public.helper_rating_summary;
-- And confirm the option is on:
--   select relname, reloptions from pg_class where relname = 'helper_rating_summary';
