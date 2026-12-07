-- 017_find_helpers.sql — Helper search on the server (bug #54, 3 Dec)
-- Run this in the Supabase SQL Editor after 016. Safe to re-run; it only adds
-- two functions and one index, and never changes or deletes data.
--
-- Before, the app downloaded every profile, every subject choice and every
-- rating average at start-up and picked helpers in the browser. Supabase sends
-- at most 1000 rows per request, so in a whole school some students would
-- silently be missing (from the Help page and as names in the feed).
-- Now the Help page asks the database for the helpers of ONE subject, already
-- ranked the same way the app ranked them (findHelpers in src/lib/helpers.js):
--   1. students before teachers (votes from students do not rank teachers);
--   2. students by helpful votes in that subject, most first;
--   3. then by how close their grade is to mine (no grade = last);
--   4. then higher grade first, then name.
-- Never listed: me, accounts still waiting for teacher approval, and students
-- I blocked. The database still checks every help request itself (015).

-- Rating averages for some helpers only. Like private.helper_rating_summary()
-- (010) it runs with its owner's rights and returns ONLY aggregates — never
-- single ratings or comments — and lives in `private`, which the API does not
-- expose.
create or replace function private.helper_rating_summary_for(helper_ids uuid[])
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
  where r.helper_id = any (helper_ids)
  group by r.helper_id
$$;

revoke all on function private.helper_rating_summary_for(uuid[]) from public, anon;
grant execute on function private.helper_rating_summary_for(uuid[]) to authenticated;

-- Runs with the caller's rights (security invoker), so every row-level rule
-- still applies: profiles and subjects are readable by signed-in users, and
-- blocks only shows the caller's own blocks.
-- max_students keeps the answer well under Supabase's 1000-row limit: only the
-- best-ranked students are sent (the app says so when the list is cut).
-- Teachers come after the students and are always all sent, so a long student
-- list never hides them.
create or replace function public.find_helpers(p_subject text, max_students integer default 100)
returns table (
  id uuid,
  display_name text,
  grade smallint,
  role text,
  avatar_url text,
  reputation integer,
  you_teach text[],
  rating_average numeric,
  rating_count integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  with me as (
    select p.id, p.grade
    from public.profiles p
    where p.id = (select auth.uid())
  ),
  my_offers as (
    select s.subject
    from public.user_subjects s
    where s.user_id = (select auth.uid()) and s.kind = 'offer'
  ),
  candidates as (
    select
      p.id,
      p.display_name,
      p.grade,
      p.role,
      p.avatar_url,
      (p.role = 'teacher') as is_teacher
    from public.user_subjects s
    join public.profiles p on p.id = s.user_id
    where s.subject = p_subject
      and s.kind = 'offer'
      and p.id is distinct from (select auth.uid())
      and not (p.role <> 'teacher' and p.requested_role is not distinct from 'teacher')
      and not exists (
        select 1 from public.blocks b
        where b.blocker_id = (select auth.uid()) and b.blocked_id = p.id
      )
  ),
  scored as (
    select
      c.*,
      coalesce((
        select count(v.id)::integer
        from public.explanations e
        join public.votes v on v.explanation_id = e.id
        where e.author_id = c.id and e.subject = p_subject
      ), 0) as reputation,
      abs(c.grade - (select me.grade from me)) as grade_gap
    from candidates c
  ),
  ranked as (
    select
      sc.*,
      row_number() over (
        partition by sc.is_teacher
        order by
          sc.reputation desc,
          sc.grade_gap asc nulls last,
          coalesce(sc.grade, 0) desc,
          sc.display_name,
          sc.id
      ) as place
    from scored sc
  ),
  kept as (
    select * from ranked k
    where k.is_teacher or k.place <= greatest(1, least(coalesce(max_students, 100), 500))
  )
  select
    r.id,
    r.display_name,
    r.grade,
    r.role,
    r.avatar_url,
    r.reputation,
    -- A two-way trade: subjects I teach that this student needs.
    case when r.is_teacher then array[]::text[] else coalesce((
      select array_agg(n.subject order by n.subject)
      from public.user_subjects n
      where n.user_id = r.id and n.kind = 'need'
        and n.subject in (select o.subject from my_offers o)
    ), array[]::text[]) end,
    rs.average,
    coalesce(rs.ratings, 0)
  from kept r
  left join private.helper_rating_summary_for(
    (select array_agg(x.id) from kept x)
  ) rs on rs.helper_id = r.id
  order by r.is_teacher, r.place
$$;

revoke all on function public.find_helpers(text, integer) from public, anon;
grant execute on function public.find_helpers(text, integer) to authenticated;

-- Helpers are looked up by subject; the primary key starts with user_id.
create index if not exists user_subjects_subject_kind_idx
  on public.user_subjects (subject, kind, user_id);

analyze public.user_subjects;

notify pgrst, 'reload schema';

-- Check (signed in as a student in the app, or in the SQL Editor where
-- auth.uid() is null, so "me" is nobody and nothing is excluded):
--   select display_name, role, reputation, rating_average
--   from public.find_helpers('Math');
