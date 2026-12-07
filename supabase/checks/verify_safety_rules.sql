-- verify_safety_rules.sql — read-only check that every safety rule from the
-- migrations is really in the database (added 3 Dec after 006 turned out to be
-- only partly applied). Run it in the SQL Editor; every line should show ✅.
-- It only reads the database catalog and changes nothing.

with fn as (select proname, prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'),
trg as (select tgname from pg_trigger where not tgisinternal),
rt as (select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'),
checks(step, what, ok) as (values
  ('001', 'chat: max one message every few seconds',      exists (select 1 from fn where prosrc like '%sending messages too fast%') and exists (select 1 from trg where tgname = 'messages_rules')),
  ('001', 'chat: live updates for messages',              exists (select 1 from rt where tablename = 'messages')),
  ('001', 'help requests: live updates',                  exists (select 1 from rt where tablename = 'help_requests')),
  ('002', 'requests always start as pending',             exists (select 1 from fn where proname = 'protect_help_request' and prosrc like '%new.status := ''pending''%') and exists (select 1 from trg where tgname = 'help_requests_protect')),
  ('002', 'only the asker rates, after resolving',        exists (select 1 from fn where prosrc like '%Only the student who asked for help can rate it%') and exists (select 1 from trg where tgname = 'help_ratings_rules')),
  ('002', 'ratings: live updates',                        exists (select 1 from rt where tablename = 'help_ratings')),
  ('003+007', 'only teachers review; students edit only title/text', exists (select 1 from fn where proname = 'protect_explanation_review' and prosrc like '%Only the title and text of a post can be edited%') and exists (select 1 from trg where tgname = 'explanations_review_protect')),
  ('004', 'reports: cannot report yourself; status only', exists (select 1 from fn where prosrc like '%You cannot report your own message%') and exists (select 1 from trg where tgname = 'reports_rules')),
  ('004', 'blocks stop chat messages',                    exists (select 1 from fn where proname = 'check_message_safety') and exists (select 1 from trg where tgname = 'messages_safety')),
  ('005', 'teacher sign-up only records a request',       exists (select 1 from fn where proname = 'handle_new_user' and prosrc like '%account_type%')),
  ('006', 'teachers cannot send help requests; blocks stop requests', exists (select 1 from fn where proname = 'check_help_request_safety' and prosrc like '%Teachers answer help requests but cannot send them%') and exists (select 1 from trg where tgname = 'help_requests_safety')),
  ('007', 'editing a post clears its old votes',          exists (select 1 from fn where proname = 'clear_votes_on_edit') and exists (select 1 from trg where tgname = 'explanations_clear_votes')),
  ('007', 'new teachers lose blocks they made as students', exists (select 1 from fn where proname = 'clear_blocks_by_new_teacher') and exists (select 1 from trg where tgname = 'profiles_clear_teacher_blocks')),
  ('008', 'nobody can make themselves admin or teacher',  exists (select 1 from fn where proname = 'protect_profile_role' and prosrc like '%new.is_admin := old.is_admin%')),
  ('008', 'admin page functions',                         (select count(*) from fn where proname in ('is_admin', 'list_teacher_requests', 'list_teachers', 'decide_teacher')) = 4),
  ('014', 'teachers cannot see reports about themselves', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'reports' and qual like '%reported_user_id%') = 2),
  ('016', 'only admins remove someone else''s photo',     exists (select 1 from fn where proname = 'can_moderate_avatar' and prosrc like '%is_admin%' and prosrc not like '%is_teacher%')),
  ('017', 'helper search hides pending teachers and blocked students', exists (select 1 from fn where proname = 'find_helpers' and prosrc like '%requested_role%' and prosrc like '%public.blocks%' and not exists (select 1 from pg_proc p where p.proname = 'find_helpers' and p.prosecdef))),
  ('018', 'no asking again after a helper declined',     exists (select 1 from fn where proname = 'check_help_request_safety' and prosrc like '%declined your earlier request%') and exists (select 1 from pg_indexes where indexname = 'help_requests_declined_idx'))
)
select step, what, case when ok then '✅' else '❌ MISSING' end as result from checks order by step;
