-- SkillLoop schema (Phase 1 + 2, plus migrations in supabase/migrations/)
-- Paste and run this entire file in the Supabase SQL Editor.
-- Safe to re-run and keeps data: tables and columns are created only if missing,
-- and functions, triggers, policies and constraints are replaced in place.
-- It upgrades a live Phase 1 database as well as setting up a new project.

create extension if not exists "pgcrypto";

-- Leftover from the click-through demo; never used by the Supabase app.
drop table if exists public.reactions cascade;

-- Subjects students asked for in the survey (keep in sync with src/config/subjects.js).
-- Later phases can add columns (e.g. video_url, hidden_at, verified_at) and
-- tables (reports) without changing these core keys.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 80),
  grade smallint check (grade is null or grade between 7 and 12),
  role text not null default 'student' check (role in ('student', 'teacher')),
  created_at timestamptz not null default now()
);

create table if not exists public.user_subjects (
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null check (
    subject in (
      'Math',
      'Physics',
      'Chemistry',
      'Biology',
      'History',
      'English',
      'Computer Science',
      'Geography'
    )
  ),
  kind text not null check (kind in ('offer', 'need')),
  primary key (user_id, subject, kind)
);

create table if not exists public.explanations (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null check (
    subject in (
      'Math',
      'Physics',
      'Chemistry',
      'Biology',
      'History',
      'English',
      'Computer Science',
      'Geography'
    )
  ),
  title text not null check (char_length(trim(title)) between 1 and 120),
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  explanation_id uuid not null references public.explanations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (explanation_id, user_id)
);

-- Top-level rows are a comment + 1–5 clarity rating. Replies have parent_id and no rating.
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  explanation_id uuid not null references public.explanations (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 500),
  clarity_rating smallint,
  created_at timestamptz not null default now()
);

-- Phase 1 created feedback without replies and with a required rating.
alter table public.feedback
  add column if not exists parent_id uuid references public.feedback (id) on delete cascade;
alter table public.feedback alter column clarity_rating drop not null;
alter table public.feedback drop constraint if exists feedback_clarity_rating_check;
alter table public.feedback drop constraint if exists feedback_review_or_reply;
alter table public.feedback
  add constraint feedback_review_or_reply check (
    (parent_id is null and clarity_rating between 1 and 5)
    or (parent_id is not null and clarity_rating is null)
  );

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null check (
    subject in (
      'Math',
      'Physics',
      'Chemistry',
      'Biology',
      'History',
      'English',
      'Computer Science',
      'Geography'
    )
  ),
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create table if not exists public.help_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  helper_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null check (
    subject in (
      'Math',
      'Physics',
      'Chemistry',
      'Biology',
      'History',
      'English',
      'Computer Science',
      'Geography'
    )
  ),
  question_id uuid references public.questions (id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'resolved')),
  created_at timestamptz not null default now(),
  constraint help_requests_not_self check (requester_id <> helper_id)
);

-- What the student needs help with. Stored on the request, not in questions,
-- so only the requester and helper can read it (questions are visible to all).
-- New requests must have a topic (see protect_help_request); older rows may not.
alter table public.help_requests add column if not exists topic text;
alter table public.help_requests add column if not exists message text;
alter table public.help_requests drop constraint if exists help_requests_topic_length;
alter table public.help_requests
  add constraint help_requests_topic_length
  check (topic is null or char_length(trim(topic)) between 1 and 120);
alter table public.help_requests drop constraint if exists help_requests_message_length;
alter table public.help_requests
  add constraint help_requests_message_length
  check (message is null or char_length(trim(message)) between 1 and 1000);

-- A request can now end as 'resolved'. Who resolved it and when is set by the
-- database, never by the browser.
alter table public.help_requests add column if not exists resolved_at timestamptz;
alter table public.help_requests add column if not exists resolved_by uuid references public.profiles (id) on delete set null;
alter table public.help_requests drop constraint if exists help_requests_status_check;
alter table public.help_requests
  add constraint help_requests_status_check
  check (status in ('pending', 'accepted', 'declined', 'resolved'));

create index if not exists explanations_created_at_idx on public.explanations (created_at desc);
create index if not exists explanations_author_idx on public.explanations (author_id);
create index if not exists votes_explanation_idx on public.votes (explanation_id);
create index if not exists votes_user_idx on public.votes (user_id);
create index if not exists feedback_explanation_idx on public.feedback (explanation_id);
create index if not exists user_subjects_user_idx on public.user_subjects (user_id);
create index if not exists questions_created_at_idx on public.questions (created_at desc);
create index if not exists help_requests_helper_idx on public.help_requests (helper_id, status);
create index if not exists help_requests_requester_idx on public.help_requests (requester_id);

create unique index if not exists feedback_one_review
  on public.feedback (explanation_id, author_id)
  where parent_id is null;

create unique index if not exists help_requests_one_pending
  on public.help_requests (requester_id, helper_id, subject)
  where status = 'pending';

-- Reputation = votes from other students on that author’s explanations in a subject.
create or replace view public.subject_reputation
with (security_invoker = true) as
select
  e.author_id as user_id,
  e.subject,
  count(v.id)::integer as reputation
from public.explanations e
left join public.votes v on v.explanation_id = e.id
group by e.author_id, e.subject;

create or replace function public.prevent_self_vote()
returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1
    from public.explanations e
    where e.id = new.explanation_id
      and e.author_id = new.user_id
  ) then
    raise exception 'You cannot vote on your own explanation'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists votes_no_self_vote on public.votes;
create trigger votes_no_self_vote
  before insert on public.votes
  for each row execute function public.prevent_self_vote();

-- Runs on insert and update so an edit cannot turn a reply into a self-review
-- or move a review onto a different explanation.
create or replace function public.enforce_feedback_rules()
returns trigger
language plpgsql
as $$
declare
  explanation_author uuid;
  parent_explanation uuid;
begin
  if tg_op = 'UPDATE' then
    if new.explanation_id <> old.explanation_id
      or new.author_id <> old.author_id
      or new.parent_id is distinct from old.parent_id then
      raise exception 'Only the comment text and rating can be edited'
        using errcode = 'P0001';
    end if;
    return new;
  end if;

  select e.author_id into explanation_author
  from public.explanations e
  where e.id = new.explanation_id;

  if explanation_author is null then
    raise exception 'Explanation not found' using errcode = 'P0001';
  end if;

  if new.parent_id is null then
    if new.author_id = explanation_author then
      raise exception 'You cannot review your own explanation'
        using errcode = 'P0001';
    end if;
  else
    if new.author_id <> explanation_author then
      raise exception 'Only the author can reply'
        using errcode = 'P0001';
    end if;

    select f.explanation_id into parent_explanation
    from public.feedback f
    where f.id = new.parent_id and f.parent_id is null;

    if parent_explanation is null or parent_explanation <> new.explanation_id then
      raise exception 'Reply must belong to a comment on this explanation'
        using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists feedback_rules on public.feedback;
create trigger feedback_rules
  before insert or update on public.feedback
  for each row execute function public.enforce_feedback_rules();

-- Allowed status changes:
--   pending  -> accepted | declined   only by the helper
--   accepted -> resolved              by either student (RLS limits updates to them)
-- Everything else is final. New requests always start as pending, so nobody can
-- create an already-accepted request and open a chat without the helper agreeing.
-- Subject and block checks are in check_help_request_safety (Step 5 below).
create or replace function public.protect_help_request()
returns trigger
language plpgsql
as $$
declare
  me uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if new.requester_id = new.helper_id then
      raise exception 'You cannot request help from yourself'
        using errcode = 'P0001';
    end if;

    if coalesce(trim(new.topic), '') = '' then
      raise exception 'Say what topic you need help with'
        using errcode = 'P0001';
    end if;

    -- The attached question must be the requester's own and in the same subject.
    if new.question_id is not null and not exists (
      select 1
      from public.questions q
      where q.id = new.question_id
        and q.author_id = new.requester_id
        and q.subject = new.subject
    ) then
      raise exception 'The question must be yours and in the same subject'
        using errcode = 'P0001';
    end if;

    new.status := 'pending';
    new.resolved_at := null;
    new.resolved_by := null;
    return new;
  end if;

  if new.requester_id <> old.requester_id
    or new.helper_id <> old.helper_id
    or new.subject <> old.subject
    or new.question_id is distinct from old.question_id
    or new.topic is distinct from old.topic
    or new.message is distinct from old.message then
    raise exception 'Only the status of a request can change'
      using errcode = 'P0001';
  end if;

  new.resolved_at := old.resolved_at;
  new.resolved_by := old.resolved_by;

  if new.status = old.status then
    return new;
  end if;

  if old.status = 'pending' then
    if new.status not in ('accepted', 'declined') then
      raise exception 'A new request can only be accepted or declined'
        using errcode = 'P0001';
    end if;
    -- auth.uid() is null in the SQL editor, where an admin may fix data by hand.
    if me is not null and me <> old.helper_id then
      raise exception 'Only the helper can accept or decline this request'
        using errcode = 'P0001';
    end if;
  elsif old.status = 'accepted' then
    if new.status <> 'resolved' then
      raise exception 'An accepted request can only be marked as resolved'
        using errcode = 'P0001';
    end if;
    new.resolved_at := now();
    new.resolved_by := me;
  elsif old.status = 'resolved' then
    raise exception 'This request is already resolved'
      using errcode = 'P0001';
  else
    raise exception 'This request was already answered'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists help_requests_protect on public.help_requests;
create trigger help_requests_protect
  before insert or update on public.help_requests
  for each row execute function public.protect_help_request();

-- (Replaced by the teacher sign-up block at the end of this file.)
-- Students cannot promote themselves. Admins change role in the SQL editor
-- (auth.uid() is null there).
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.role := 'student';
  elsif tg_op = 'UPDATE' and auth.uid() is not null then
    new.role := old.role;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_protect_role on public.profiles;
create trigger profiles_protect_role
  before insert or update on public.profiles
  for each row execute function public.protect_profile_role();

alter table public.profiles enable row level security;
alter table public.user_subjects enable row level security;
alter table public.explanations enable row level security;
alter table public.votes enable row level security;
alter table public.feedback enable row level security;
alter table public.questions enable row level security;
alter table public.help_requests enable row level security;

drop policy if exists "profiles select authenticated" on public.profiles;
create policy "profiles select authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles insert own student" on public.profiles;
create policy "profiles insert own student"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid() and role = 'student');

drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "user_subjects select authenticated" on public.user_subjects;
create policy "user_subjects select authenticated"
  on public.user_subjects for select
  to authenticated
  using (true);

drop policy if exists "user_subjects insert own" on public.user_subjects;
create policy "user_subjects insert own"
  on public.user_subjects for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "user_subjects delete own" on public.user_subjects;
create policy "user_subjects delete own"
  on public.user_subjects for delete
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "explanations select authenticated" on public.explanations;
create policy "explanations select authenticated"
  on public.explanations for select
  to authenticated
  using (true);

drop policy if exists "explanations insert own" on public.explanations;
create policy "explanations insert own"
  on public.explanations for insert
  to authenticated
  with check (author_id = auth.uid());

drop policy if exists "explanations update own" on public.explanations;
create policy "explanations update own"
  on public.explanations for update
  to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

drop policy if exists "explanations delete own" on public.explanations;
create policy "explanations delete own"
  on public.explanations for delete
  to authenticated
  using (author_id = auth.uid());

drop policy if exists "votes select authenticated" on public.votes;
create policy "votes select authenticated"
  on public.votes for select
  to authenticated
  using (true);

drop policy if exists "votes insert own not self" on public.votes;
create policy "votes insert own not self"
  on public.votes for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and not exists (
      select 1
      from public.explanations e
      where e.id = explanation_id
        and e.author_id = auth.uid()
    )
  );

drop policy if exists "votes delete own" on public.votes;
create policy "votes delete own"
  on public.votes for delete
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "feedback select authenticated" on public.feedback;
create policy "feedback select authenticated"
  on public.feedback for select
  to authenticated
  using (true);

drop policy if exists "feedback insert own" on public.feedback;
create policy "feedback insert own"
  on public.feedback for insert
  to authenticated
  with check (
    author_id = auth.uid()
    and (
      parent_id is null
      or exists (
        select 1
        from public.explanations e
        where e.id = explanation_id
          and e.author_id = auth.uid()
      )
    )
  );

drop policy if exists "feedback update own" on public.feedback;
create policy "feedback update own"
  on public.feedback for update
  to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

drop policy if exists "feedback delete own" on public.feedback;
create policy "feedback delete own"
  on public.feedback for delete
  to authenticated
  using (author_id = auth.uid());

drop policy if exists "questions select authenticated" on public.questions;
create policy "questions select authenticated"
  on public.questions for select
  to authenticated
  using (true);

drop policy if exists "questions insert own" on public.questions;
create policy "questions insert own"
  on public.questions for insert
  to authenticated
  with check (author_id = auth.uid());

drop policy if exists "questions delete own" on public.questions;
create policy "questions delete own"
  on public.questions for delete
  to authenticated
  using (author_id = auth.uid());

drop policy if exists "help_requests select involved" on public.help_requests;
create policy "help_requests select involved"
  on public.help_requests for select
  to authenticated
  using (requester_id = auth.uid() or helper_id = auth.uid());

drop policy if exists "help_requests insert own" on public.help_requests;
create policy "help_requests insert own"
  on public.help_requests for insert
  to authenticated
  with check (requester_id = auth.uid() and helper_id <> auth.uid());

-- Both students may update a request (the trigger decides which change each
-- may make). Previously only the helper could.
drop policy if exists "help_requests helper update" on public.help_requests;
drop policy if exists "help_requests participants update" on public.help_requests;
create policy "help_requests participants update"
  on public.help_requests for update
  to authenticated
  using (auth.uid() in (requester_id, helper_id))
  with check (auth.uid() in (requester_id, helper_id));

revoke all on table public.profiles from anon, public;
revoke all on table public.user_subjects from anon, public;
revoke all on table public.explanations from anon, public;
revoke all on table public.votes from anon, public;
revoke all on table public.feedback from anon, public;
revoke all on table public.questions from anon, public;
revoke all on table public.help_requests from anon, public;

grant usage on schema public to authenticated;
grant select on table public.profiles, public.user_subjects, public.explanations, public.votes, public.feedback, public.questions, public.help_requests to authenticated;
grant select on public.subject_reputation to authenticated;
grant insert, update, delete on table public.profiles, public.explanations, public.feedback to authenticated;
grant insert, delete on table public.user_subjects, public.votes, public.questions to authenticated;
grant insert, update on table public.help_requests to authenticated;

-- (Replaced by the teacher sign-up block at the end of this file.)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_grade smallint;
begin
  begin
    new_grade := nullif(new.raw_user_meta_data->>'grade', '')::smallint;
  exception
    when others then
      new_grade := null;
  end;

  if new_grade is not null and (new_grade < 7 or new_grade > 12) then
    new_grade := null;
  end if;

  insert into public.profiles (id, display_name, grade, role)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), split_part(new.email, '@', 1)),
    new_grade,
    'student'
  )
  on conflict (id) do update
    set display_name = excluded.display_name,
        grade = coalesce(excluded.grade, public.profiles.grade);

  insert into public.user_subjects (user_id, subject, kind)
  select new.id, value, 'offer'
  from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'offers', '[]'::jsonb)) as value
  on conflict do nothing;

  insert into public.user_subjects (user_id, subject, kind)
  select new.id, value, 'need'
  from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'needs', '[]'::jsonb)) as value
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Help chat (same as migrations/001_chat.sql)
-- ---------------------------------------------------------------------------

-- Text-only messages between the requester and the helper of one request.
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.help_requests (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);

create index if not exists messages_request_idx on public.messages (request_id, created_at);
create index if not exists messages_sender_recent_idx on public.messages (sender_id, created_at desc);

-- Rate limit: at most 5 messages per sender in any 10 seconds. created_at is
-- always set by the server, so a client cannot backdate messages to get round
-- the limit. The advisory lock makes two messages sent at the same instant
-- count one after the other.
create or replace function public.enforce_message_rules()
returns trigger
language plpgsql
as $$
declare
  recent integer;
begin
  new.created_at := now();
  perform pg_advisory_xact_lock(hashtext('messages:' || new.sender_id::text));
  select count(*) into recent
  from public.messages m
  where m.sender_id = new.sender_id
    and m.created_at > now() - interval '10 seconds';
  if recent >= 5 then
    raise exception 'You are sending messages too fast. Wait a few seconds and try again.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_rules on public.messages;
create trigger messages_rules
  before insert on public.messages
  for each row execute function public.enforce_message_rules();

alter table public.messages enable row level security;

-- Only the two students on the request can read its messages.
drop policy if exists "messages select participants" on public.messages;
create policy "messages select participants"
  on public.messages for select
  to authenticated
  using (
    exists (
      select 1
      from public.help_requests r
      where r.id = request_id
        and auth.uid() in (r.requester_id, r.helper_id)
    )
  );

-- They can only send as themselves, and only while the request is accepted.
-- No update or delete policy: messages cannot be edited or removed by students.
drop policy if exists "messages insert participant while accepted" on public.messages;
create policy "messages insert participant while accepted"
  on public.messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1
      from public.help_requests r
      where r.id = request_id
        and r.status = 'accepted'
        and auth.uid() in (r.requester_id, r.helper_id)
    )
  );

revoke all on table public.messages from anon, public;
grant select, insert on table public.messages to authenticated;

-- Live updates: Supabase Realtime sends new messages and request status
-- changes to the browser, still filtered by the policies above.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'help_requests'
    ) then
      alter publication supabase_realtime add table public.help_requests;
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Resolve + helper ratings (same as migrations/002_resolve_and_rate.sql)
-- ---------------------------------------------------------------------------

-- One rating per resolved request, given by the student who asked for help.
create table if not exists public.help_ratings (
  request_id uuid primary key references public.help_requests (id) on delete cascade,
  rater_id uuid not null references public.profiles (id) on delete cascade,
  helper_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(trim(comment)) between 1 and 300),
  created_at timestamptz not null default now()
);

create index if not exists help_ratings_helper_idx on public.help_ratings (helper_id);

-- helper_id is copied from the request, so a rating can never be pointed at
-- someone who did not help.
create or replace function public.enforce_help_rating()
returns trigger
language plpgsql
as $$
declare
  req public.help_requests%rowtype;
begin
  select * into req from public.help_requests where id = new.request_id;
  if not found then
    raise exception 'Help request not found' using errcode = 'P0001';
  end if;
  if req.status <> 'resolved' then
    raise exception 'You can rate the help once the request is resolved'
      using errcode = 'P0001';
  end if;
  if new.rater_id <> req.requester_id then
    raise exception 'Only the student who asked for help can rate it'
      using errcode = 'P0001';
  end if;
  new.helper_id := req.helper_id;
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists help_ratings_rules on public.help_ratings;
create trigger help_ratings_rules
  before insert on public.help_ratings
  for each row execute function public.enforce_help_rating();

alter table public.help_ratings enable row level security;

-- A rating and its comment are visible only to the rater and the helper.
drop policy if exists "help_ratings select rater or helper" on public.help_ratings;
create policy "help_ratings select rater or helper"
  on public.help_ratings for select
  to authenticated
  using (auth.uid() in (rater_id, helper_id));

-- No update or delete policy: a rating is final.
drop policy if exists "help_ratings insert own" on public.help_ratings;
create policy "help_ratings insert own"
  on public.help_ratings for insert
  to authenticated
  with check (rater_id = auth.uid());

revoke all on table public.help_ratings from anon, public;
grant select, insert on table public.help_ratings to authenticated;

-- Everyone can see a helper's average and count, but not individual ratings
-- or comments. This view deliberately runs with its owner's rights (not
-- security_invoker) so it can average rows the viewer cannot read; it only
-- ever returns these aggregates.
create or replace view public.helper_rating_summary as
select
  helper_id,
  round(avg(rating)::numeric, 1) as average,
  count(*)::integer as ratings
from public.help_ratings
group by helper_id;

revoke all on public.helper_rating_summary from anon, public;
grant select on public.helper_rating_summary to authenticated;

-- Live updates: a helper sees a new rating (and their new average) without a reload.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'help_ratings'
    ) then
    alter publication supabase_realtime add table public.help_ratings;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Teacher review (same as migrations/003_teacher_review.sql)
-- ---------------------------------------------------------------------------

-- True when the signed-in user is a teacher. security definer so it can be
-- used inside RLS policies without depending on the caller's own policies.
create or replace function public.is_teacher()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'teacher'
  );
$$;

revoke all on function public.is_teacher() from public, anon;
grant execute on function public.is_teacher() to authenticated;

alter table public.explanations add column if not exists review_status text not null default 'none';
alter table public.explanations add column if not exists teacher_note text;
alter table public.explanations add column if not exists reviewed_by uuid references public.profiles (id) on delete set null;
alter table public.explanations add column if not exists reviewed_at timestamptz;
alter table public.explanations drop constraint if exists explanations_review_status_check;
alter table public.explanations
  add constraint explanations_review_status_check
  check (review_status in ('none', 'verified', 'needs_correction', 'hidden'));
alter table public.explanations drop constraint if exists explanations_teacher_note_check;
alter table public.explanations
  add constraint explanations_teacher_note_check
  check (teacher_note is null or char_length(trim(teacher_note)) between 1 and 500);

-- (Replaced by the editing-posts block at the end of this file.)
-- Only teachers may set the review fields, and teachers may change nothing
-- else on a student's post. Who reviewed and when is set here, not by the browser.
create or replace function public.protect_explanation_review()
returns trigger
language plpgsql
as $$
declare
  me uuid := auth.uid();
begin
  -- SQL editor (no signed-in user): an admin may fix data by hand.
  if me is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.review_status := 'none';
    new.teacher_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    return new;
  end if;

  if new.review_status is distinct from old.review_status
    or new.teacher_note is distinct from old.teacher_note
    or new.reviewed_by is distinct from old.reviewed_by
    or new.reviewed_at is distinct from old.reviewed_at then
    if not public.is_teacher() then
      raise exception 'Only teachers can review explanations' using errcode = 'P0001';
    end if;
    if new.review_status = 'needs_correction' and coalesce(trim(new.teacher_note), '') = '' then
      raise exception 'Write a short note saying what needs correcting' using errcode = 'P0001';
    end if;
    if new.review_status = 'none' then
      new.teacher_note := null;
    end if;
    new.reviewed_by := case when new.review_status = 'none' then null else me end;
    new.reviewed_at := case when new.review_status = 'none' then null else now() end;
  end if;

  if old.author_id <> me
    and (new.title is distinct from old.title
      or new.body is distinct from old.body
      or new.subject is distinct from old.subject
      or new.author_id is distinct from old.author_id
      or new.created_at is distinct from old.created_at) then
    raise exception 'Teachers can review a post but not change what the student wrote'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists explanations_review_protect on public.explanations;
create trigger explanations_review_protect
  before insert or update on public.explanations
  for each row execute function public.protect_explanation_review();

-- Hidden posts disappear for students; the author and teachers still see them.
-- (Step 5 below replaces this policy to also hide posts from students you blocked.)
drop policy if exists "explanations select authenticated" on public.explanations;
drop policy if exists "explanations select visible" on public.explanations;
create policy "explanations select visible"
  on public.explanations for select
  to authenticated
  using (review_status <> 'hidden' or author_id = auth.uid() or public.is_teacher());

-- Teachers may update any post (the trigger limits them to the review fields).
drop policy if exists "explanations teacher review" on public.explanations;
create policy "explanations teacher review"
  on public.explanations for update
  to authenticated
  using (public.is_teacher())
  with check (public.is_teacher());

-- ---------------------------------------------------------------------------
-- Reports and blocks (same as migrations/004_reports_and_blocks.sql)
-- ---------------------------------------------------------------------------

-- Reports

-- A student reports one chat message or one explanation. The reported text is
-- copied into the report (snapshot), so a teacher can read a reported chat
-- message without being able to read any chat.
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('message', 'explanation')),
  message_id uuid references public.messages (id) on delete set null,
  explanation_id uuid references public.explanations (id) on delete set null,
  reported_user_id uuid references public.profiles (id) on delete set null,
  reason text not null check (reason in ('wrong_info', 'copied', 'rude', 'other')),
  details text,
  snapshot_title text,
  snapshot text not null default '',
  status text not null default 'open' check (status in ('open', 'handled')),
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  -- At most one target; it can become null later if the post or chat is deleted.
  constraint reports_one_target check (num_nonnulls(message_id, explanation_id) <= 1)
);

alter table public.reports drop constraint if exists reports_details_check;
alter table public.reports
  add constraint reports_details_check
  check (details is null or char_length(trim(details)) between 1 and 500);

create index if not exists reports_status_created_idx on public.reports (status, created_at desc);
create index if not exists reports_reporter_idx on public.reports (reporter_id);

-- One report per student per message or explanation.
create unique index if not exists reports_one_per_message
  on public.reports (reporter_id, message_id)
  where message_id is not null;
create unique index if not exists reports_one_per_explanation
  on public.reports (reporter_id, explanation_id)
  where explanation_id is not null;

-- New report: check the reporter may see the target, copy its text and author,
-- and start it as open. Runs with the reporter's rights, so RLS decides what
-- they can see: a chat message only if they are in that chat, an explanation
-- only if it is visible to them.
-- Update: only teachers, and only the status; who handled it and when is set here.
create or replace function public.enforce_report_rules()
returns trigger
language plpgsql
as $$
declare
  me uuid := auth.uid();
  msg public.messages%rowtype;
  post public.explanations%rowtype;
begin
  if tg_op = 'UPDATE' then
    if me is not null and not public.is_teacher() then
      raise exception 'Only teachers can update reports' using errcode = 'P0001';
    end if;
    if new.reporter_id is distinct from old.reporter_id
      or new.target_type is distinct from old.target_type
      or new.message_id is distinct from old.message_id
      or new.explanation_id is distinct from old.explanation_id
      or new.reported_user_id is distinct from old.reported_user_id
      or new.reason is distinct from old.reason
      or new.details is distinct from old.details
      or new.snapshot_title is distinct from old.snapshot_title
      or new.snapshot is distinct from old.snapshot
      or new.created_at is distinct from old.created_at then
      raise exception 'Only the status of a report can change' using errcode = 'P0001';
    end if;
    if new.status is distinct from old.status then
      new.handled_by := case when new.status = 'handled' then me else null end;
      new.handled_at := case when new.status = 'handled' then now() else null end;
    else
      new.handled_by := old.handled_by;
      new.handled_at := old.handled_at;
    end if;
    return new;
  end if;

  new.details := nullif(trim(new.details), '');
  new.status := 'open';
  new.handled_by := null;
  new.handled_at := null;
  new.created_at := now();

  if new.target_type = 'message' then
    if new.message_id is null or new.explanation_id is not null then
      raise exception 'Pick the message you want to report' using errcode = 'P0001';
    end if;
    select * into msg from public.messages where id = new.message_id;
    if not found then
      raise exception 'That message was not found' using errcode = 'P0001';
    end if;
    if msg.sender_id = new.reporter_id then
      raise exception 'You cannot report your own message' using errcode = 'P0001';
    end if;
    new.reported_user_id := msg.sender_id;
    new.snapshot_title := null;
    new.snapshot := msg.body;
  else
    if new.explanation_id is null or new.message_id is not null then
      raise exception 'Pick the explanation you want to report' using errcode = 'P0001';
    end if;
    select * into post from public.explanations where id = new.explanation_id;
    if not found then
      raise exception 'That explanation was not found' using errcode = 'P0001';
    end if;
    if post.author_id = new.reporter_id then
      raise exception 'You cannot report your own explanation' using errcode = 'P0001';
    end if;
    new.reported_user_id := post.author_id;
    new.snapshot_title := post.title;
    new.snapshot := post.body;
  end if;

  return new;
end;
$$;

drop trigger if exists reports_rules on public.reports;
create trigger reports_rules
  before insert or update on public.reports
  for each row execute function public.enforce_report_rules();

alter table public.reports enable row level security;

-- The reported student can never read a report, so they never learn who reported them.
drop policy if exists "reports select own or teacher" on public.reports;
create policy "reports select own or teacher"
  on public.reports for select
  to authenticated
  using (reporter_id = auth.uid() or public.is_teacher());

drop policy if exists "reports insert own" on public.reports;
create policy "reports insert own"
  on public.reports for insert
  to authenticated
  with check (reporter_id = auth.uid());

-- No delete policy: a report stays on record.
drop policy if exists "reports teacher update" on public.reports;
create policy "reports teacher update"
  on public.reports for update
  to authenticated
  using (public.is_teacher())
  with check (public.is_teacher());

revoke all on table public.reports from anon, public;
grant select, insert, update on table public.reports to authenticated;

-- ---------------------------------------------------------------------------
-- Blocks
-- ---------------------------------------------------------------------------

create table if not exists public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

alter table public.blocks enable row level security;

-- Only the blocker sees their block list; the blocked student is not told.
drop policy if exists "blocks select own" on public.blocks;
create policy "blocks select own"
  on public.blocks for select
  to authenticated
  using (blocker_id = auth.uid());

-- Teachers cannot be blocked.
drop policy if exists "blocks insert own" on public.blocks;
create policy "blocks insert own"
  on public.blocks for insert
  to authenticated
  with check (
    blocker_id = auth.uid()
    and not exists (
      select 1 from public.profiles p where p.id = blocked_id and p.role = 'teacher'
    )
  );

drop policy if exists "blocks delete own" on public.blocks;
create policy "blocks delete own"
  on public.blocks for delete
  to authenticated
  using (blocker_id = auth.uid());

revoke all on table public.blocks from anon, public;
grant select, insert, delete on table public.blocks to authenticated;

-- Runs with the owner's rights because a blocked student cannot read the
-- blocker's row (see "blocks select own"). Triggers run before RLS checks the
-- new row, so rows a student is not allowed to write are skipped here and left
-- for RLS to reject; otherwise the error could reveal who blocked whom. The
-- error text does not say "blocked", so the blocked student is not told.
--   * Bug #16: the helper must teach (offer) the subject.
--   * Nobody can send a request to, or accept one from, a student when either
--     of them has blocked the other.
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

-- No new messages in a chat once either student has blocked the other.
-- Same rules as above: only the sender's own messages in their own chat are
-- checked here, and the error reads like any closed chat.
create or replace function public.check_message_safety()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is not null and (
    me <> new.sender_id
    or not exists (
      select 1 from public.help_requests r
      where r.id = new.request_id and me in (r.requester_id, r.helper_id)
    )
  ) then
    return new;
  end if;

  if exists (
    select 1
    from public.help_requests r
    join public.blocks b
      on (b.blocker_id = r.requester_id and b.blocked_id = r.helper_id)
      or (b.blocker_id = r.helper_id and b.blocked_id = r.requester_id)
    where r.id = new.request_id
  ) then
    raise exception 'This chat is closed, so new messages cannot be sent.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.check_message_safety() from public, anon, authenticated;

drop trigger if exists messages_safety on public.messages;
create trigger messages_safety
  before insert on public.messages
  for each row execute function public.check_message_safety();

-- The blocker no longer sees the blocked student's explanations (the Step 4
-- rules for hidden posts still apply).
drop policy if exists "explanations select visible" on public.explanations;
create policy "explanations select visible"
  on public.explanations for select
  to authenticated
  using (
    (review_status <> 'hidden' or author_id = auth.uid() or public.is_teacher())
    and not exists (
      select 1 from public.blocks b
      where b.blocker_id = auth.uid() and b.blocked_id = author_id
    )
  );

-- ---------------------------------------------------------------------------
-- Teacher sign-up requests (same as migrations/005_teacher_requests.sql)
-- ---------------------------------------------------------------------------

-- Choosing "Teacher" at sign-up only sends a request. The account stays a
-- student account (and the app shows a waiting screen) until an admin approves it:
--   update public.profiles set role = 'teacher' where id = '<auth user uuid>';
-- To see open requests:
--   select id, display_name, created_at from public.profiles where requested_role = 'teacher';
-- To refuse one, delete that user under Authentication → Users.

alter table public.profiles add column if not exists requested_role text;
alter table public.profiles drop constraint if exists profiles_requested_role_check;
alter table public.profiles
  add constraint profiles_requested_role_check
  check (requested_role is null or requested_role = 'teacher');

-- Students cannot promote themselves; only an admin in the SQL editor
-- (auth.uid() is null there) changes role. A student may request teacher or
-- withdraw the request. Approving the request clears it.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.role := 'student';
  elsif tg_op = 'UPDATE' and auth.uid() is not null then
    new.role := old.role;
  end if;
  if new.role = 'teacher' then
    new.requested_role := null;
  end if;
  return new;
end;
$$;

-- Same as before, plus: account_type 'teacher' in the sign-up data records a
-- teacher request (never the teacher role itself). Teachers pick no subjects.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_grade smallint;
  wants_teacher boolean := coalesce(new.raw_user_meta_data->>'account_type', '') = 'teacher';
begin
  begin
    new_grade := nullif(new.raw_user_meta_data->>'grade', '')::smallint;
  exception
    when others then
      new_grade := null;
  end;

  if wants_teacher or (new_grade is not null and (new_grade < 7 or new_grade > 12)) then
    new_grade := null;
  end if;

  insert into public.profiles (id, display_name, grade, role, requested_role)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), split_part(new.email, '@', 1)),
    new_grade,
    'student',
    case when wants_teacher then 'teacher' end
  )
  on conflict (id) do update
    set display_name = excluded.display_name,
        grade = coalesce(excluded.grade, public.profiles.grade),
        requested_role = coalesce(excluded.requested_role, public.profiles.requested_role);

  if wants_teacher then
    return new;
  end if;

  insert into public.user_subjects (user_id, subject, kind)
  select new.id, value, 'offer'
  from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'offers', '[]'::jsonb)) as value
  on conflict do nothing;

  insert into public.user_subjects (user_id, subject, kind)
  select new.id, value, 'need'
  from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'needs', '[]'::jsonb)) as value
  on conflict do nothing;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Teachers as helpers (same as migrations/006_teacher_helpers.sql)
-- ---------------------------------------------------------------------------

-- Approved teachers can list subjects they teach, and students can ask them
-- for help. Because a teacher is an adult talking 1:1 with a student:
--   * only students can start a help request (a teacher never contacts a
--     student first), and a teacher cannot be asked while their teacher
--     account is still waiting for approval;
--   * students can block a teacher (this closes the chat);
--   * a teacher cannot see or handle reports about themselves, so they never
--     learn who reported them and cannot close those reports.

-- Same as Step 5, plus the two teacher rules at the top of the INSERT branch.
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

-- Anyone can be blocked now, including teachers (Step 5 excluded them).
drop policy if exists "blocks insert own" on public.blocks;
create policy "blocks insert own"
  on public.blocks for insert
  to authenticated
  with check (blocker_id = auth.uid());

-- Teachers handle reports, except reports about themselves.
drop policy if exists "reports select own or teacher" on public.reports;
create policy "reports select own or teacher"
  on public.reports for select
  to authenticated
  using (
    reporter_id = auth.uid()
    or (public.is_teacher() and reported_user_id is distinct from auth.uid())
  );

drop policy if exists "reports teacher update" on public.reports;
create policy "reports teacher update"
  on public.reports for update
  to authenticated
  using (public.is_teacher() and reported_user_id is distinct from auth.uid())
  with check (public.is_teacher() and reported_user_id is distinct from auth.uid());

-- Teachers do not need help: remove "needs" left from before approval.
delete from public.user_subjects s
using public.profiles p
where p.id = s.user_id and p.role = 'teacher' and s.kind = 'need';

-- ---------------------------------------------------------------------------
-- Editing posts; teachers do not block (same as migrations/007_edit_posts.sql)
-- ---------------------------------------------------------------------------

-- Students can now fix the title and text of their own explanations, so that a
-- teacher's "needs correction" note can be acted on. So that an edit cannot be
-- used to sneak changed content past teachers and readers:
--   * a teacher-verified post goes back to "not reviewed" when its text changes;
--   * helpful votes are cleared, because they were for the old text;
--   * the subject and the post date cannot change, and a post a teacher hid
--     cannot be edited (only a teacher can bring it back);
--   * edits are at least 30 seconds apart, and edited_at is set here, never
--     by the browser. Reports keep the text as it was when reported.
-- Teachers can no longer block students: a block hides the student's posts
-- from the blocker, which would get in the way of teacher oversight.

alter table public.explanations add column if not exists edited_at timestamptz;

-- Step 4 rules for teacher review fields, plus the author editing rules above.
create or replace function public.protect_explanation_review()
returns trigger
language plpgsql
as $$
declare
  me uuid := auth.uid();
  text_changed boolean;
begin
  -- SQL editor (no signed-in user): an admin may fix data by hand.
  if me is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.review_status := 'none';
    new.teacher_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.edited_at := null;
    return new;
  end if;

  if new.review_status is distinct from old.review_status
    or new.teacher_note is distinct from old.teacher_note
    or new.reviewed_by is distinct from old.reviewed_by
    or new.reviewed_at is distinct from old.reviewed_at then
    if not public.is_teacher() then
      raise exception 'Only teachers can review explanations' using errcode = 'P0001';
    end if;
    if new.review_status = 'needs_correction' and coalesce(trim(new.teacher_note), '') = '' then
      raise exception 'Write a short note saying what needs correcting' using errcode = 'P0001';
    end if;
    if new.review_status = 'none' then
      new.teacher_note := null;
    end if;
    new.reviewed_by := case when new.review_status = 'none' then null else me end;
    new.reviewed_at := case when new.review_status = 'none' then null else now() end;
  end if;

  if old.author_id <> me then
    if new.title is distinct from old.title
      or new.body is distinct from old.body
      or new.subject is distinct from old.subject
      or new.author_id is distinct from old.author_id
      or new.created_at is distinct from old.created_at then
      raise exception 'Teachers can review a post but not change what the student wrote'
        using errcode = 'P0001';
    end if;
    new.edited_at := old.edited_at;
    return new;
  end if;

  -- The author editing their own post.
  if new.id is distinct from old.id
    or new.subject is distinct from old.subject
    or new.created_at is distinct from old.created_at then
    raise exception 'Only the title and text of a post can be edited' using errcode = 'P0001';
  end if;

  text_changed := trim(new.title) is distinct from trim(old.title)
    or trim(new.body) is distinct from trim(old.body);
  if not text_changed then
    new.edited_at := old.edited_at;
    return new;
  end if;

  if old.review_status = 'hidden' then
    raise exception 'A teacher hid this post, so it cannot be edited. Ask your teacher about it.'
      using errcode = 'P0001';
  end if;
  if old.edited_at > now() - interval '30 seconds' then
    raise exception 'Please wait a few seconds before editing again' using errcode = 'P0001';
  end if;

  new.edited_at := now();
  if old.review_status = 'verified' then
    new.review_status := 'none';
    new.teacher_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
  end if;
  return new;
end;
$$;

-- Votes were for the old text. Runs with the owner's rights because students
-- may only delete their own votes.
create or replace function public.clear_votes_on_edit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.votes where explanation_id = new.id;
  return null;
end;
$$;

revoke all on function public.clear_votes_on_edit() from public, anon, authenticated;

drop trigger if exists explanations_clear_votes on public.explanations;
create trigger explanations_clear_votes
  after update on public.explanations
  for each row
  when (new.edited_at is not null and new.edited_at is distinct from old.edited_at)
  execute function public.clear_votes_on_edit();

-- Teachers cannot block. Students can still block anyone, teachers included (006).
drop policy if exists "blocks insert own" on public.blocks;
create policy "blocks insert own"
  on public.blocks for insert
  to authenticated
  with check (blocker_id = auth.uid() and not public.is_teacher());

-- Blocks a teacher made earlier (for example as a student, before approval).
delete from public.blocks b
using public.profiles p
where p.id = b.blocker_id and p.role = 'teacher';

-- And the same whenever someone is approved as a teacher later.
create or replace function public.clear_blocks_by_new_teacher()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.blocks where blocker_id = new.id;
  return null;
end;
$$;

revoke all on function public.clear_blocks_by_new_teacher() from public, anon, authenticated;

drop trigger if exists profiles_clear_teacher_blocks on public.profiles;
create trigger profiles_clear_teacher_blocks
  after update of role on public.profiles
  for each row
  when (new.role = 'teacher' and old.role is distinct from 'teacher')
  execute function public.clear_blocks_by_new_teacher();

-- ---------------------------------------------------------------------------
-- Admin approves teachers in the app (same as migrations/008_admin_approvals.sql)
-- ---------------------------------------------------------------------------

-- A school admin approves or declines teacher sign-ups on the app's Admin page
-- instead of in the SQL editor, and can remove teacher rights again. Being an
-- admin is set only here, in the SQL editor, never from the app. Make the
-- first admin (normally your own teacher account) like this:
--   update public.profiles set is_admin = true where id = '<auth user uuid>';

alter table public.profiles add column if not exists is_admin boolean not null default false;

-- True when the signed-in user is an admin (same pattern as is_teacher()).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and is_admin
  );
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Step 5 rules, plus: nobody can make themselves an admin from the app, and an
-- admin may change someone's role only through the functions below.
create or replace function public.protect_profile_role()
returns trigger
language plpgsql
as $$
declare
  -- Inside decide_teacher(), run by an admin.
  admin_action boolean := auth.uid() is not null
    and coalesce(current_setting('skillloop.admin_action', true), '') = 'on'
    and public.is_admin();
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.role := 'student';
      new.is_admin := false;
    elsif not admin_action then
      new.role := old.role;
      new.is_admin := old.is_admin;
    end if;
  end if;
  if new.role = 'teacher' then
    new.requested_role := null;
  end if;
  return new;
end;
$$;

-- Admin only: open teacher requests, with the sign-up email so the admin can
-- check it is a real school address. Emails are not readable any other way.
create or replace function public.list_teacher_requests()
returns table (id uuid, display_name text, email text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see teacher requests' using errcode = 'P0001';
  end if;
  return query
    select p.id, p.display_name, u.email::text, p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.requested_role = 'teacher' and p.role <> 'teacher'
    order by p.created_at;
end;
$$;

-- Admin only: current teachers with their email.
create or replace function public.list_teachers()
returns table (id uuid, display_name text, email text, is_admin boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can see this list' using errcode = 'P0001';
  end if;
  return query
    select p.id, p.display_name, u.email::text, p.is_admin
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'teacher'
    order by p.display_name;
end;
$$;

-- Admin only: 'approve' a pending request, 'decline' it (the account stays a
-- student account), or 'remove' teacher rights from a teacher.
create or replace function public.decide_teacher(target uuid, decision text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  person public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve teachers' using errcode = 'P0001';
  end if;
  select * into person from public.profiles where id = target;
  if not found then
    raise exception 'That account was not found' using errcode = 'P0001';
  end if;

  perform set_config('skillloop.admin_action', 'on', true);
  if decision = 'approve' then
    if person.role = 'teacher' or person.requested_role is distinct from 'teacher' then
      raise exception 'This person has no open teacher request' using errcode = 'P0001';
    end if;
    update public.profiles set role = 'teacher' where id = target;
  elsif decision = 'decline' then
    if person.requested_role is distinct from 'teacher' then
      raise exception 'This person has no open teacher request' using errcode = 'P0001';
    end if;
    update public.profiles set requested_role = null where id = target;
  elsif decision = 'remove' then
    if person.role <> 'teacher' then
      raise exception 'This person is not a teacher' using errcode = 'P0001';
    end if;
    if target = auth.uid() then
      raise exception 'You cannot remove your own teacher rights' using errcode = 'P0001';
    end if;
    update public.profiles set role = 'student', is_admin = false where id = target;
  else
    raise exception 'Unknown decision' using errcode = 'P0001';
  end if;
  perform set_config('skillloop.admin_action', 'off', true);
end;
$$;

revoke all on function public.list_teacher_requests() from public, anon;
revoke all on function public.list_teachers() from public, anon;
revoke all on function public.decide_teacher(uuid, text) from public, anon;
grant execute on function public.list_teacher_requests() to authenticated;
grant execute on function public.list_teachers() to authenticated;
grant execute on function public.decide_teacher(uuid, text) to authenticated;

notify pgrst, 'reload schema';

-- Make the first admin (who then approves teachers on the Admin page). SQL editor only:
-- update public.profiles set is_admin = true where id = '<auth user uuid>';
-- Or approve a teacher request by hand:
-- update public.profiles set role = 'teacher' where id = '<auth user uuid>';

-- ---------------------------------------------------------------------------
-- Feed indexes (same as migrations/009_feed_indexes.sql)
-- ---------------------------------------------------------------------------
create index if not exists explanations_subject_recent_idx
  on public.explanations (subject, created_at desc, id desc);
create index if not exists explanations_review_recent_idx
  on public.explanations (review_status, created_at desc, id desc);
create index if not exists explanations_author_recent_idx
  on public.explanations (author_id, created_at desc, id desc);
create index if not exists explanations_recent_idx
  on public.explanations (created_at desc, id desc);
create index if not exists feedback_explanation_created_idx
  on public.feedback (explanation_id, created_at);
create index if not exists help_requests_requester_recent_idx
  on public.help_requests (requester_id, created_at desc);


-- ---------------------------------------------------------------------------
-- Same as migrations/010_rating_summary_invoker.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- Same as migrations/011_rls_initplan.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Profile pictures (same as migrations/012_avatars.sql; needs Supabase Storage)
-- ---------------------------------------------------------------------------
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
set search_path = ''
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
set search_path = ''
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

-- ---------------------------------------------------------------------------
-- Same as migrations/013_policy_tuning.sql
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Same as migrations/016_admin_only_photo_removal.sql (replaces the 012 rule)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Same as migrations/018_no_asking_again_after_decline.sql (replaces the 015 function)
-- ---------------------------------------------------------------------------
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
